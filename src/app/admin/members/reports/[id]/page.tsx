import Link from "next/link";
import { notFound } from "next/navigation";
import { sql } from "@/lib/db";
import { getOrg, requireStaff } from "@/lib/request";
import { AdminNav } from "@/components/AdminNav";
import type { ImportReport } from "@/lib/members-import";
import { fmtDateTime } from "@/lib/time";

export const dynamic = "force-dynamic";

export default async function Report({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const org = await getOrg();
  const u = await requireStaff("register_officer", "election_admin", "auditor", "reviewer");
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const [row] = await sql<{ file_name: string; dry_run: boolean; created_at: Date; report: ImportReport }[]>`
    select file_name, dry_run, created_at, report from import_reports where id = ${id} and organisation_id = ${org.id}`;
  if (!row) notFound();
  const r = row.report;
  return (
    <>
      <AdminNav user={u} />
      <h1>{row.dry_run ? "Trial run" : "Import applied"}: {row.file_name}</h1>
      <p className="muted small">{fmtDateTime(row.created_at, org.time_zone)} · file fingerprint <span className="mono">{r.fileSha256.slice(0, 16)}</span></p>
      <div className={`alert ${row.dry_run ? "info" : "ok"}`}>
        {row.dry_run
          ? <>Nothing was changed. {r.rows} rows read, {r.errors.length} rejected
              {r.markedNonFinancial !== undefined ? `, ${r.markedNonFinancial} members not on the list would be marked not financial` : ""}.
              Upload again with &quot;Apply the changes&quot; ticked to save them.</>
          : <>{r.inserted} added, {r.updated} updated, {r.unchanged} unchanged, {r.financialChanges} financial-status changes logged
              {r.markedNonFinancial !== undefined ? `, ${r.markedNonFinancial} members not on the list marked not financial` : ""}.</>}
      </div>
      {r.contactsOnly && <div className="alert warn">The financial-status cut-off had passed, so this import only corrected contact details. No member was added and no financial status changed.</div>}
      <div className="grid two">
        <div className="card"><h3 style={{ marginTop: 0 }}>Rejected rows ({r.errors.length})</h3>
          {r.errors.length === 0 ? <p className="muted">None.</p> : <ul className="small">{r.errors.slice(0, 200).map((x, i) => <li key={i}>Line {x.line}: {x.problem}</li>)}</ul>}
        </div>
        <div className="card"><h3 style={{ marginTop: 0 }}>Shared contacts</h3>
          <p className="small">Members sharing an email or phone may not receive their own sign-in code reliably.</p>
          <p className="small"><strong>Emails:</strong> {r.sharedEmails.join(", ") || "none"}</p>
          <p className="small"><strong>Phones:</strong> {r.sharedPhones.join(", ") || "none"}</p>
        </div>
      </div>
      <h2>Warnings ({r.warnings.length})</h2>
      <div className="card">{r.warnings.length === 0 ? <p className="muted">None.</p> :
        <ul className="small">{r.warnings.slice(0, 500).map((x, i) => <li key={i}>Line {x.line}: {x.problem}</li>)}</ul>}</div>
      <p><Link href="/admin/members">Back to members</Link></p>
    </>
  );
}
