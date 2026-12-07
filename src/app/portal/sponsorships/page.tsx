import Link from "next/link";
import { getOrg, requireMember } from "@/lib/request";
import { sponsorRequests, ROLE_LABEL } from "@/lib/submission";
import { fmtDateTime } from "@/lib/time";

export const dynamic = "force-dynamic";

const STATE: Record<string, string> = { pending: "Waiting for you", confirmed: "You confirmed", declined: "You declined" };

export default async function Sponsorships() {
  const org = await getOrg();
  const m = await requireMember("/portal/sponsorships");
  const rows = await sponsorRequests(org.id, m.id);
  return (
    <>
      <Link className="back" href="/portal">Back to my portal</Link>
      <h1>Sponsorship requests</h1>
      <p className="lede">Candidates who have named you as their sponsor or co-sponsor.</p>
      {rows.length === 0 ? <div className="card"><p className="muted" style={{ margin: 0 }}>No one has named you as a sponsor or co-sponsor.</p></div> : (
        <div className="tablewrap"><table>
          <thead><tr><th>Candidate</th><th>Office</th><th>Your role</th><th>Status</th><th></th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id}>
              <td>{r.candidate}<div className="small muted">{r.candidate_no} · form {r.serial_no}</div></td>
              <td>{r.position}</td>
              <td>{ROLE_LABEL[r.role]}</td>
              <td><span className={`pill ${r.state}`}>{STATE[r.state]}</span>{r.decided_at && <div className="small muted">{fmtDateTime(r.decided_at, org.time_zone)}</div>}</td>
              <td><Link className={`btn small ${r.state === "pending" ? "primary" : "secondary"}`} href={`/portal/sponsorships/${r.id}`}>{r.state === "pending" ? "Review and respond" : "View"}</Link></td>
            </tr>))}</tbody>
        </table></div>
      )}
    </>
  );
}
