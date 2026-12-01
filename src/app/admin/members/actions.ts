"use server";
import { redirect } from "next/navigation";
import { sql } from "@/lib/db";
import { clientIp, getOrg, requireStaff } from "@/lib/request";
import { importMembers } from "@/lib/members-import";
import { audit } from "@/lib/audit";

const MAX_CSV_BYTES = 5 * 1024 * 1024;

export async function uploadMembers(fd: FormData) {
  const org = await getOrg();
  const u = await requireStaff("register_officer");
  const file = fd.get("file");
  const apply = fd.get("apply") === "on";
  if (!(file instanceof File) || file.size === 0) redirect("/admin/members?e=nofile");
  if (file.size > MAX_CSV_BYTES) redirect("/admin/members?e=toolarge");
  const text = await file.text();
  if (!/membership_no/i.test(text.split(/\r?\n/, 1)[0] ?? "")) redirect("/admin/members?e=format");
  let reportId: string;
  try {
    const r = await importMembers(org.id, text, { dryRun: !apply, actor: u.full_name, actorId: u.id });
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
