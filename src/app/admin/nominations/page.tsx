import { sql } from "@/lib/db";
import { getOrg, requireStaff } from "@/lib/request";
import { AdminNav } from "@/components/AdminNav";
import { fmtDateTime } from "@/lib/time";
import { issuanceRows } from "@/lib/issuance";
import Link from "next/link";
import { submissionRows } from "@/lib/submission";

const STATE: Record<string, string> = {
  awaiting_fee: "Awaiting fee", issued: "Issued", draft: "Draft", awaiting_sponsors: "With sponsors", submitted: "Submitted", withdrawn: "Withdrawn", void: "Void",
};
const ESTATE: Record<string, string> = { pending: "Waiting", confirmed: "Confirmed", declined: "Declined", cancelled: "Cancelled" };

export const dynamic = "force-dynamic";

export default async function Issuance() {
  const org = await getOrg();
  const u = await requireStaff("election_admin", "reviewer", "auditor", "fee_verifier");
  const [rows, subs] = await Promise.all([issuanceRows(org.id), submissionRows(org.id)]);
  const count = (st: string) => subs.filter((x) => x.state === st).length;
  return (
    <>
      <AdminNav user={u} />
      <h1>Nominations</h1>
      <div className="card"><div className="stats">
        <div className="stat"><b>{count("submitted")}</b><span>Submitted</span></div>
        <div className="stat"><b>{count("awaiting_sponsors")}</b><span>With sponsors</span></div>
        <div className="stat"><b>{count("draft") + count("issued")}</b><span>Not yet submitted</span></div>
        <div className="stat"><b>{subs.length}</b><span>Forms issued</span></div>
      </div></div>
      <h2>Submissions</h2>
      <div className="tablewrap">
        <table>
          <thead><tr><th>Serial</th><th>Candidate</th><th>Status</th><th>Sponsor</th><th>Co-sponsor</th><th>Documents</th><th>Submitted</th></tr></thead>
          <tbody>
            {subs.length === 0 && <tr><td colSpan={7} className="muted">No forms issued yet.</td></tr>}
            {subs.map((r) => (
              <tr key={r.id}>
                <td className="mono"><Link href={`/admin/nominations/${r.id}`}>{r.serial_no}</Link></td>
                <td>{r.member_name}<div className="small muted">{r.membership_no} · {r.position}</div></td>
                <td><span className={`pill ${r.state}`}>{STATE[r.state] ?? r.state}</span></td>
                <td className="small">{r.sponsor_state ? ESTATE[r.sponsor_state] : "–"}</td>
                <td className="small">{r.cosponsor_state ? ESTATE[r.cosponsor_state] : "–"}</td>
                <td>{r.files}</td>
                <td className="small">{r.submitted_at ? fmtDateTime(r.submitted_at, org.time_zone) : "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h2>Issuance register</h2>
      <p><a className="btn secondary small" href="/api/admin/nominations.csv">Download CSV</a></p>
      <div className="tablewrap">
        <table>
          <thead><tr><th>Serial</th><th>Member</th><th>Office</th><th>Method</th><th>Status</th><th>Issued</th><th>PDF downloads</th></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={7} className="muted">No forms issued yet.</td></tr>}
            {rows.map((r) => (
              <tr key={r.serial_no}>
                <td className="mono">{r.serial_no}</td>
                <td>{r.member_name}<div className="small muted">{r.membership_no} · {r.grade ?? "-"} · {r.branch ?? "-"}</div></td>
                <td>{r.position}</td>
                <td>{r.mode === "online" ? "Online" : "Download"}</td>
                <td><span className={`pill ${r.state}`}>{r.state.replace("_", " ")}</span></td>
                <td className="small">{r.issued_at ? fmtDateTime(r.issued_at, org.time_zone) : "-"}</td>
                <td>{r.downloaded_count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
