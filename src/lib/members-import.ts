// Member register import from the organisation's authoritative record (CSV).
// Upserts on membership number, normalises contacts, reports problems, and
// records every financial-status change for the audit trail.
import { sql } from "./db";
import { audit } from "./audit";
import { sha256Hex } from "./crypto";

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], field = "", q = false;
  const s = text.replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') { if (s[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((x) => x.trim() !== "")) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((x) => x.trim() !== "")) rows.push(row);
  return rows;
}

/** Nigerian numbers to E.164; other numbers must already include a country code. */
export function normalisePhone(raw: string): string | null {
  const t = raw.trim();
  if (!t) return null;
  // A cell may hold one number with spaces ("080 335 43027") or several ("0803... ; 0818...").
  const candidates = [t, ...t.split(/[;,/]|\s{2,}/), ...t.split(/\s+/)];
  for (const c of candidates) {
    const d = c.replace(/[^\d+]/g, "");
    if (/^\+\d{8,15}$/.test(d)) return d;
    if (/^0[789][01]\d{8}$/.test(d)) return `+234${d.slice(1)}`;
    if (/^234[789][01]\d{8}$/.test(d)) return `+${d}`;
    if (/^[789][01]\d{8}$/.test(d)) return `+234${d}`;
  }
  return null;
}

export function normaliseEmail(raw: string): string | null {
  // A cell may hold several addresses ("a@x.com, b@y.com"); use the first valid one.
  for (const part of raw.split(/[,;\s]+/)) {
    const e = part.trim().toLowerCase();
    if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e)) return e;
  }
  return null;
}

function truthy(v: string): boolean {
  return /^(1|y|yes|true|financial)$/i.test(v.trim());
}

const REQUIRED = ["membership_no", "first_name", "last_name"];
const KNOWN = ["membership_no", "title", "first_name", "last_name", "other_names", "email", "phone", "grade", "branch", "is_financial", "financial_as_of", "status"];

export type ImportReport = {
  fileSha256: string; rows: number; inserted: number; updated: number; unchanged: number; financialChanges: number;
  errors: Array<{ line: number; problem: string }>;
  warnings: Array<{ line: number; problem: string }>;
  sharedEmails: string[]; sharedPhones: string[];
};

export async function importMembers(orgId: string, csvText: string, opts: { dryRun?: boolean; actor?: string; actorId?: string } = {}): Promise<ImportReport> {
  const fileSha256 = sha256Hex(csvText);
  const [head, ...body] = parseCsv(csvText);
  const cols = head.map((h) => h.trim().toLowerCase().replace(/\s+/g, "_"));
  for (const r of REQUIRED) if (!cols.includes(r)) throw new Error(`Missing required column: ${r}`);
  const extra = cols.filter((c) => !KNOWN.includes(c));

  const report: ImportReport = { fileSha256, rows: body.length, inserted: 0, updated: 0, unchanged: 0, financialChanges: 0, errors: [], warnings: [], sharedEmails: [], sharedPhones: [] };
  const seen = new Set<string>();
  const emailCount = new Map<string, number>(), phoneCount = new Map<string, number>();
  type Rec = { line: number; membership_no: string; title: string | null; first_name: string; last_name: string; other_names: string | null;
    email: string | null; phone: string | null; grade: string | null; branch: string | null; is_financial: boolean; financial_as_of: string | null;
    status: string; attributes: Record<string, string> };
  const recs: Rec[] = [];

  body.forEach((row, i) => {
    const line = i + 2;
    const get = (k: string) => (row[cols.indexOf(k)] ?? "").trim();
    const no = get("membership_no").toUpperCase();
    if (!no || !get("first_name") || !get("last_name")) { report.errors.push({ line, problem: "Missing membership number, first name or last name" }); return; }
    if (seen.has(no)) { report.errors.push({ line, problem: `Duplicate membership number ${no} in file` }); return; }
    seen.add(no);
    const email = get("email") ? normaliseEmail(get("email")) : null;
    if (get("email") && !email) report.warnings.push({ line, problem: `Invalid email "${get("email")}" ignored` });
    const phone = get("phone") ? normalisePhone(get("phone")) : null;
    if (get("phone") && !phone) report.warnings.push({ line, problem: `Unrecognised phone "${get("phone")}" ignored` });
    if (!email && !phone) report.warnings.push({ line, problem: `${no} has no usable email or phone and will not be able to sign in` });
    const asOf = get("financial_as_of");
    if (asOf && !/^\d{4}-\d{2}-\d{2}$/.test(asOf)) report.warnings.push({ line, problem: `financial_as_of must be YYYY-MM-DD; "${asOf}" ignored` });
    const status = get("status").toLowerCase() || "active";
    if (!["active", "suspended", "deceased", "removed"].includes(status)) { report.errors.push({ line, problem: `Unknown status "${status}"` }); return; }
    if (email) emailCount.set(email, (emailCount.get(email) ?? 0) + 1);
    if (phone) phoneCount.set(phone, (phoneCount.get(phone) ?? 0) + 1);
    const attributes: Record<string, string> = {};
    for (const c of extra) if (get(c)) attributes[c] = get(c);
    recs.push({ line, membership_no: no, title: get("title") || null, first_name: get("first_name"), last_name: get("last_name"),
      other_names: get("other_names") || null, email, phone, grade: get("grade") || null, branch: get("branch") || null,
      is_financial: truthy(get("is_financial")), financial_as_of: /^\d{4}-\d{2}-\d{2}$/.test(asOf) ? asOf : null, status, attributes });
  });
  report.sharedEmails = [...emailCount].filter(([, n]) => n > 1).map(([e]) => e);
  report.sharedPhones = [...phoneCount].filter(([, n]) => n > 1).map(([p]) => p);
  if (opts.dryRun) return report;

  await sql.begin(async (tx) => {
    type Old = { id: string; membership_no: string; is_financial: boolean; email: string | null; phone: string | null; first_name: string;
      last_name: string; grade: string | null; branch: string | null; status: string };
    const existing = new Map<string, Old>();
    for (const o of await tx<Old[]>`
      select id, membership_no, is_financial, email, phone, first_name, last_name, grade, branch, status
      from members where organisation_id = ${orgId} for update`) existing.set(o.membership_no, o);

    const fresh = recs.filter((r) => !existing.has(r.membership_no));
    for (let i = 0; i < fresh.length; i += 500) {
      const rows = fresh.slice(i, i + 500).map((r) => ({
        organisation_id: orgId, membership_no: r.membership_no, title: r.title, first_name: r.first_name, last_name: r.last_name,
        other_names: r.other_names, email: r.email, phone: r.phone, grade: r.grade, branch: r.branch, is_financial: r.is_financial,
        financial_as_of: r.financial_as_of, status: r.status, attributes: r.attributes,
      }));
      await tx`insert into members ${tx(rows, "organisation_id", "membership_no", "title", "first_name", "last_name", "other_names", "email",
        "phone", "grade", "branch", "is_financial", "financial_as_of", "status", "attributes")}`;
    }
    report.inserted = fresh.length;

    for (const r of recs) {
      const old = existing.get(r.membership_no);
      if (!old) continue;
      const changed = old.is_financial !== r.is_financial || old.email !== r.email || old.phone !== r.phone || old.first_name !== r.first_name ||
        old.last_name !== r.last_name || old.grade !== r.grade || old.branch !== r.branch || old.status !== r.status;
      if (!changed) { report.unchanged++; continue; }
      await tx`update members set title = ${r.title}, first_name = ${r.first_name}, last_name = ${r.last_name}, other_names = ${r.other_names},
        email = ${r.email}, phone = ${r.phone}, grade = ${r.grade}, branch = ${r.branch}, is_financial = ${r.is_financial},
        financial_as_of = ${r.financial_as_of}, status = ${r.status}, attributes = ${tx.json(r.attributes)}, updated_at = now()
        where id = ${old.id}`;
      if (old.is_financial !== r.is_financial) {
        report.financialChanges++;
        await tx`insert into member_status_changes (organisation_id, member_id, field, old_value, new_value, reason, state, requested_by, decided_at)
          values (${orgId}, ${old.id}, 'is_financial', ${String(old.is_financial)}, ${String(r.is_financial)},
                  ${`Register import ${fileSha256.slice(0, 12)}`}, 'approved', ${opts.actorId ?? null}, now())`;
      }
      report.updated++;
    }
    await audit({ organisationId: orgId, actorType: opts.actorId ? "staff" : "platform", actorId: opts.actorId ?? null, action: "register.members_imported",
      detail: { file_sha256: fileSha256, rows: report.rows, inserted: report.inserted, updated: report.updated, financial_changes: report.financialChanges,
        errors: report.errors.length, operator: opts.actor ?? null } }, tx);
  });
  return report;
}
