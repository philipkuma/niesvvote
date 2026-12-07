// Member register import from the organisation's authoritative record (CSV).
// Upserts on membership ID, keeps telephone numbers as written, reports problems, and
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

export function normaliseEmail(raw: string): string | null {
  // A cell may hold several addresses ("a@x.com, b@y.com"); use the first valid one.
  for (const part of raw.split(/[,;\s]+/)) {
    const e = part.trim().toLowerCase();
    if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e)) return e;
  }
  return null;
}

/** Phone numbers are stored exactly as supplied (trimmed); formatting is done in the CSV. */
export function cleanPhone(raw: string): string | null {
  const t = raw.trim().replace(/\s+/g, " ");
  return t ? t.slice(0, 40) : null;
}

const TITLES = new Set(["ALHAJI", "ALHAJA", "CHIEF", "DR", "MR", "MRS", "MISS", "MS", "PROF", "ESV", "ENGR", "SIR", "ARC", "BARR"]);

/** "SURNAME First Other" (surname first, as on the NIESV register) → parts. */
export function splitFullName(raw: string): { title: string | null; last: string; first: string } | null {
  const toks = raw.replace(/,/g, " ").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const titles: string[] = [];
  while (toks.length > 1 && TITLES.has(toks[0].toUpperCase().replace(/\.$/, ""))) titles.push(toks.shift()!);
  if (!toks.length) return null;
  const tc = (w: string) => w.toLowerCase().replace(/(^|[-'\s])\p{L}/gu, (m) => m.toUpperCase());
  return {
    title: titles.length ? titles.map(tc).join(" ") : null,
    last: tc(toks[0].replace(/\.+$/, "")),
    first: toks.slice(1).map(tc).join(" ") || "-",
  };
}

// Template columns and the header spellings accepted for each (the NIESV export uses the second set).
const COLUMNS: Record<string, string[]> = {
  membership_id: ["membershipid", "membershipno", "membershipnumber", "membershipnum"],
  full_name: ["fullname", "name", "membername"],
  email: ["email", "emailaddress"],
  telephone: ["telephone", "telephonenumber", "phone", "phonenumber", "mobile"],
  category: ["category", "grade", "membershipcategory"],
  branch: ["branch", "chapter"],
};
export const TEMPLATE_HEADER = "membership_id,full_name,email,telephone,category,branch";

function mapHeader(head: string[]): Record<string, number> {
  const norm = head.map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ""));
  const idx: Record<string, number> = {};
  for (const [col, names] of Object.entries(COLUMNS)) {
    const i = norm.findIndex((h) => names.includes(h));
    if (i > -1) idx[col] = i;
  }
  return idx;
}

export type ImportReport = {
  fileSha256: string; rows: number; inserted: number; updated: number; unchanged: number; financialChanges: number;
  markedNonFinancial?: number;
  errors: Array<{ line: number; problem: string }>;
  warnings: Array<{ line: number; problem: string }>;
  sharedEmails: string[]; sharedPhones: string[];
  contactsOnly?: boolean;
};

export async function importMembers(
  orgId: string, csvText: string,
  opts: { dryRun?: boolean; actor?: string; actorId?: string; markAbsentNonFinancial?: boolean; asOf?: string; contactsOnly?: boolean } = {},
): Promise<ImportReport> {
  // After the financial-status cut-off an import may only correct contact details: no member is added and no status changes.
  if (opts.contactsOnly) opts = { ...opts, markAbsentNonFinancial: false };
  const fileSha256 = sha256Hex(csvText);
  const [head = [], ...body] = parseCsv(csvText);
  const idx = mapHeader(head);
  for (const r of ["membership_id", "full_name"]) if (idx[r] === undefined) throw new Error(`Missing required column: ${r}`);
  const asOf = opts.asOf ?? new Date(Date.now() + 3600_000).toISOString().slice(0, 10);

  const report: ImportReport = { fileSha256, rows: body.length, inserted: 0, updated: 0, unchanged: 0, financialChanges: 0, errors: [], warnings: [], sharedEmails: [], sharedPhones: [], contactsOnly: !!opts.contactsOnly };
  const seen = new Set<string>();
  const emailCount = new Map<string, number>(), phoneCount = new Map<string, number>();
  type Rec = { line: number; membership_no: string; title: string | null; first_name: string; last_name: string; other_names: string | null;
    email: string | null; phone: string | null; grade: string | null; branch: string | null; is_financial: boolean; financial_as_of: string | null;
    status: string; attributes: Record<string, string> };
  const recs: Rec[] = [];

  body.forEach((row, i) => {
    const line = i + 2;
    const get = (k: string) => (idx[k] === undefined ? "" : (row[idx[k]] ?? "").trim());
    const no = get("membership_id").toUpperCase();
    const name = splitFullName(get("full_name"));
    if (!no || !name) { report.errors.push({ line, problem: "Missing membership ID or full name" }); return; }
    if (seen.has(no)) { report.errors.push({ line, problem: `Duplicate membership ID ${no} in file` }); return; }
    seen.add(no);
    const email = get("email") ? normaliseEmail(get("email")) : null;
    if (get("email") && !email) report.warnings.push({ line, problem: `Invalid email "${get("email")}" ignored` });
    const phone = cleanPhone(get("telephone"));
    if (phone && !/^\+\d{8,15}$/.test(phone)) report.warnings.push({ line, problem: `${no}: telephone "${phone}" is not in international format (e.g. +2348031234567); SMS codes will not reach it` });
    if (!email && !phone) report.warnings.push({ line, problem: `${no} has no email or telephone and will not be able to sign in` });
    if (email) emailCount.set(email, (emailCount.get(email) ?? 0) + 1);
    if (phone) phoneCount.set(phone, (phoneCount.get(phone) ?? 0) + 1);
    const cat = get("category");
    recs.push({ line, membership_no: no, title: name.title, first_name: name.first, last_name: name.last, other_names: null, email, phone,
      grade: cat ? cat.charAt(0).toUpperCase() + cat.slice(1).toLowerCase() : null, branch: get("branch") || null,
      // The upload is the list of financially up-to-date members.
      is_financial: true, financial_as_of: asOf, status: "active", attributes: {} });
  });
  report.sharedEmails = [...emailCount].filter(([, n]) => n > 1).map(([e]) => e);
  report.sharedPhones = [...phoneCount].filter(([, n]) => n > 1).map(([p]) => p);
  if (opts.markAbsentNonFinancial) {
    const [{ n }] = await sql<{ n: number }[]>`
      select count(*)::int as n from members where organisation_id = ${orgId} and is_financial
        and not (membership_no = any(${[...seen]}))`;
    report.markedNonFinancial = n;
  }
  if (opts.dryRun) return report;

  await sql.begin(async (tx) => {
    type Old = { id: string; membership_no: string; is_financial: boolean; email: string | null; phone: string | null; first_name: string;
      last_name: string; grade: string | null; branch: string | null; status: string };
    const existing = new Map<string, Old>();
    for (const o of await tx<Old[]>`
      select id, membership_no, is_financial, email, phone, first_name, last_name, grade, branch, status
      from members where organisation_id = ${orgId} for update`) existing.set(o.membership_no, o);

    const fresh = opts.contactsOnly ? [] : recs.filter((r) => !existing.has(r.membership_no));
    if (opts.contactsOnly) for (const r of recs) if (!existing.has(r.membership_no))
      report.warnings.push({ line: r.line, problem: `${r.membership_no} not added: the financial-status cut-off has passed` });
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
      if (opts.contactsOnly) { r.is_financial = old.is_financial; r.status = old.status; }
      const changed = old.is_financial !== r.is_financial || old.email !== r.email || old.phone !== r.phone || old.first_name !== r.first_name ||
        old.last_name !== r.last_name || old.grade !== r.grade || old.branch !== r.branch || old.status !== r.status;
      if (!changed) { report.unchanged++; continue; }
      await tx`update members set title = ${r.title}, first_name = ${r.first_name}, last_name = ${r.last_name}, other_names = ${r.other_names},
        email = ${r.email}, phone = ${r.phone}, grade = ${r.grade}, branch = ${r.branch}, is_financial = ${r.is_financial},
        financial_as_of = coalesce(${opts.contactsOnly ? null : r.financial_as_of}::date, financial_as_of), status = ${r.status}, attributes = ${tx.json(r.attributes)}, updated_at = now()
        where id = ${old.id}`;
      if (old.is_financial !== r.is_financial) {
        report.financialChanges++;
        await tx`insert into member_status_changes (organisation_id, member_id, field, old_value, new_value, reason, state, requested_by, decided_at)
          values (${orgId}, ${old.id}, 'is_financial', ${String(old.is_financial)}, ${String(r.is_financial)},
                  ${`Register import ${fileSha256.slice(0, 12)}`}, 'approved', ${opts.actorId ?? null}, now())`;
      }
      report.updated++;
    }
    if (opts.markAbsentNonFinancial) {
      const absent = await tx<{ id: string }[]>`
        update members set is_financial = false, updated_at = now()
        where organisation_id = ${orgId} and is_financial and not (membership_no = any(${[...seen]})) returning id`;
      for (const a of absent) {
        await tx`insert into member_status_changes (organisation_id, member_id, field, old_value, new_value, reason, state, requested_by, decided_at)
          values (${orgId}, ${a.id}, 'is_financial', 'true', 'false', ${`Not on financial list ${fileSha256.slice(0, 12)}`}, 'approved', ${opts.actorId ?? null}, now())`;
      }
      report.markedNonFinancial = absent.length;
    }
    await audit({ organisationId: orgId, actorType: opts.actorId ? "staff" : "platform", actorId: opts.actorId ?? null, action: "register.members_imported",
      detail: { file_sha256: fileSha256, rows: report.rows, inserted: report.inserted, updated: report.updated, financial_changes: report.financialChanges,
        errors: report.errors.length, marked_non_financial: report.markedNonFinancial ?? 0, operator: opts.actor ?? null } }, tx);
  });
  return report;
}
