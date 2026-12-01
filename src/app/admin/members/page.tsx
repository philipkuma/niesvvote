import Link from "next/link";
import { sql } from "@/lib/db";
import { getOrg, hasRole, requireStaff } from "@/lib/request";
import { AdminNav } from "@/components/AdminNav";
import { fmtDateTime } from "@/lib/time";
import { uploadMembers } from "./actions";

export const dynamic = "force-dynamic";

const ERR: Record<string, string> = {
  nofile: "Choose a CSV file to upload.",
  toolarge: "The file is larger than 5 MB.",
  format: "The file must be a CSV with the template columns: membership_id, full_name, email, telephone, category, branch.",
};

type Row = { membership_no: string; title: string | null; first_name: string; last_name: string; email: string | null; phone: string | null;
  grade: string | null; branch: string | null; is_financial: boolean };

export default async function Members({ searchParams }: { searchParams: Promise<{ q?: string; e?: string }> }) {
  const org = await getOrg();
  const u = await requireStaff("register_officer", "election_admin", "auditor", "reviewer");
  const { q, e } = await searchParams;
  const [c] = await sql<{ total: number; financial: number; fellows: number; no_email: number; no_contact: number }[]>`
    select count(*)::int total, count(*) filter (where is_financial)::int financial, count(*) filter (where grade ilike 'fellow')::int fellows,
      count(*) filter (where email is null)::int no_email, count(*) filter (where email is null and phone is null)::int no_contact
    from members where organisation_id = ${org.id} and status = 'active'`;
  const term = (q ?? "").trim().slice(0, 60);
  const rows = term
    ? await sql<Row[]>`select membership_no, title, first_name, last_name, email, phone, grade, branch, is_financial from members
        where organisation_id = ${org.id} and (membership_no ilike ${term + "%"} or last_name ilike ${term + "%"} or email ilike ${"%" + term + "%"})
        order by last_name limit 50`
    : await sql<Row[]>`select membership_no, title, first_name, last_name, email, phone, grade, branch, is_financial from members
        where organisation_id = ${org.id} and status = 'active' and email is null and phone is null order by membership_no limit 100`;
  const reports = await sql<{ id: string; file_name: string; dry_run: boolean; created_at: Date; who: string | null; rows: number }[]>`
    select r.id, r.file_name, r.dry_run, r.created_at, s.full_name as who, (r.report->>'rows')::int as rows
    from import_reports r left join staff_users s on s.id = r.staff_id where r.organisation_id = ${org.id} order by r.created_at desc limit 10`;
  return (
    <>
      <AdminNav user={u} />
      <h1>Members</h1>
      <div className="card">
        <div className="stats">
          <div className="stat"><b>{c.total.toLocaleString("en-NG")}</b><span>Active members</span></div>
          <div className="stat"><b>{c.financial.toLocaleString("en-NG")}</b><span>Financial</span></div>
          <div className="stat"><b>{c.fellows.toLocaleString("en-NG")}</b><span>Fellows</span></div>
          <div className="stat"><b>{c.no_email.toLocaleString("en-NG")}</b><span>Without email</span></div>
          <div className="stat"><b>{c.no_contact.toLocaleString("en-NG")}</b><span>Cannot sign in</span></div>
        </div>
      </div>

      {hasRole(u, "register_officer") && (
        <>
          <h2>Upload the member list</h2>
          {e && ERR[e] && <div className="alert bad">{ERR[e]}</div>}
          <form action={uploadMembers} encType="multipart/form-data" className="card">
            <p className="small">Upload the list of financially up-to-date members as a CSV with the columns
              <strong> membership ID, full name (surname first), email, telephone, category</strong> and <strong>branch</strong>.{" "}
              <a href="/templates/member-upload-template.csv" download>Download the template</a>.</p>
            <p className="small muted">Telephone numbers are saved exactly as written, so include the country code (for example +2348031234567).
              Everyone on the list is recorded as financial. Members already on the portal are updated; nobody is deleted.</p>
            <label htmlFor="file">CSV file</label>
            <input id="file" name="file" type="file" accept=".csv,text/csv" required />
            <label className="check"><input type="checkbox" name="mark_absent" /> <span>Mark members who are not on this list as not financial</span></label>
            <label className="check"><input type="checkbox" name="apply" /> <span>Apply the changes. Leave this unticked for a trial run that changes nothing.</span></label>
            <div className="actions"><button className="btn primary" type="submit">Upload</button></div>
          </form>
        </>
      )}

      {reports.length > 0 && (
        <>
          <h2>Recent uploads</h2>
          <div className="tablewrap"><table>
            <thead><tr><th>When</th><th>File</th><th>Type</th><th>Rows</th><th>By</th></tr></thead>
            <tbody>{reports.map((r) => (
              <tr key={r.id}>
                <td className="small"><Link href={`/admin/members/reports/${r.id}`}>{fmtDateTime(r.created_at, org.time_zone)}</Link></td>
                <td className="small">{r.file_name}</td><td>{r.dry_run ? "Trial run" : "Applied"}</td><td>{r.rows}</td><td className="small">{r.who}</td>
              </tr>))}</tbody>
          </table></div>
        </>
      )}

      <h2>{term ? `Search results for "${term}"` : "Members who cannot sign in (no email or phone)"}</h2>
      <form className="actions" action="/admin/members">
        <input name="q" type="text" placeholder="Membership no., surname or email" defaultValue={term} style={{ maxWidth: 320 }} />
        <button className="btn secondary small" type="submit">Search</button>
      </form>
      <div className="tablewrap" style={{ marginTop: 10 }}><table>
        <thead><tr><th>No.</th><th>Name</th><th>Grade</th><th>Branch</th><th>Email</th><th>Phone</th><th>Financial</th></tr></thead>
        <tbody>
          {rows.length === 0 && <tr><td colSpan={7} className="muted">None.</td></tr>}
          {rows.map((m) => (
            <tr key={m.membership_no}>
              <td className="mono small">{m.membership_no}</td><td>{m.last_name.toUpperCase()} {m.first_name}</td><td>{m.grade}</td><td>{m.branch}</td>
              <td className="small">{m.email ?? "-"}</td><td className="small">{m.phone ?? "-"}</td><td>{m.is_financial ? "Yes" : "No"}</td>
            </tr>))}
        </tbody>
      </table></div>
    </>
  );
}
