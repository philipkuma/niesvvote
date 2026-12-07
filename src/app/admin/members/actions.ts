"use server";
import { redirect } from "next/navigation";
import { sql } from "@/lib/db";
import { clientIp, getOrg, isOwner, requireStaff } from "@/lib/request";
import { importMembers } from "@/lib/members-import";
import { financialCutoff } from "@/lib/elections";
import { audit } from "@/lib/audit";
import { decideFinancialChange, MemberAdminError, requestFinancialChange, updateContact } from "@/lib/member-admin";

const MAX_CSV_BYTES = 5 * 1024 * 1024;

export async function uploadMembers(fd: FormData) {
  const org = await getOrg();
  const u = await requireStaff("register_officer");
  const file = fd.get("file");
  const apply = fd.get("apply") === "on";
  const markAbsent = fd.get("mark_absent") === "on";
  if (!(file instanceof File) || file.size === 0) redirect("/admin/members?e=nofile");
  if (file.size > MAX_CSV_BYTES) redirect("/admin/members?e=toolarge");
  const text = await file.text();
  let reportId: string;
  try {
    const cutoff = await financialCutoff(org.id);
    const r = await importMembers(org.id, text, { dryRun: !apply, actor: u.full_name, actorId: u.id, markAbsentNonFinancial: markAbsent,
      contactsOnly: !!cutoff && new Date() > cutoff });
    const [row] = await sql<{ id: string }[]>`
      insert into import_reports (organisation_id, staff_id, file_name, file_sha256, dry_run, report)
      values (${org.id}, ${u.id}, ${file.name.slice(0, 200)}, ${r.fileSha256}, ${!apply}, ${sql.json(r as never)}) returning id`;
    reportId = row.id;
    if (!apply) await audit({ organisationId: org.id, actorType: "staff", actorId: u.id, action: "register.import_trial",
      detail: { file_sha256: r.fileSha256, rows: r.rows }, ip: await clientIp() });
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("Missing required column")) redirect("/admin/members?e=format");
    throw err;
  }
  redirect(`/admin/members/reports/${reportId}`);
}

async function memberAction(memberId: string, fn: () => Promise<unknown>, ok: string) {
  try { await fn(); } catch (err) {
    if (err instanceof MemberAdminError) redirect(`/admin/members/${memberId}?e=${err.code}`);
    throw err;
  }
  redirect(`/admin/members/${memberId}?ok=${ok}`);
}

export async function saveContact(fd: FormData) {
  const org = await getOrg();
  const u = await requireStaff("register_officer", "election_admin");
  const id = String(fd.get("member_id") ?? "");
  await memberAction(id, async () => updateContact(org.id, u.id, id, {
    email: String(fd.get("email") ?? ""), phone: String(fd.get("phone") ?? ""), reason: String(fd.get("reason") ?? ""),
  }, await clientIp()), "contact");
}

export async function proposeFinancial(fd: FormData) {
  const org = await getOrg();
  const u = await requireStaff("register_officer", "election_admin");
  const id = String(fd.get("member_id") ?? "");
  const owner = isOwner(u);
  await memberAction(id, async () => { await requestFinancialChange(org.id, u.id, id, fd.get("to") === "true",
    String(fd.get("reason") ?? ""), await clientIp(), owner); }, owner ? "approved" : "requested");
}

export async function decideFinancial(fd: FormData) {
  const org = await getOrg();
  const u = await requireStaff("register_officer", "returning_officer", "election_admin");
  const id = String(fd.get("member_id") ?? "");
  const back = String(fd.get("back") ?? "") === "list" ? "/admin/members" : null;
  try {
    await decideFinancialChange(org.id, u.id, String(fd.get("change_id") ?? ""), fd.get("decision") === "approve", await clientIp(), isOwner(u));
  } catch (err) {
    if (err instanceof MemberAdminError) redirect(`${back ?? `/admin/members/${id}`}?e=${err.code}`);
    throw err;
  }
  redirect(`${back ?? `/admin/members/${id}`}?ok=${fd.get("decision") === "approve" ? "approved" : "rejected"}`);
}
