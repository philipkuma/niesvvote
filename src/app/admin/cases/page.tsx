import Link from "next/link";
import { getOrg, requireStaff } from "@/lib/request";
import { AdminNav } from "@/components/AdminNav";
import { currentElection } from "@/lib/elections";
import { caseRows, OUTCOMES } from "@/lib/cases";
import { fmtDateTime } from "@/lib/time";

export const dynamic = "force-dynamic";
const STATE: Record<string, string> = { open: "Open", ruling_proposed: "Ruling awaiting approval", ruled: "Ruled", withdrawn: "Withdrawn" };

export default async function Cases() {
  const org = await getOrg();
  const u = await requireStaff("election_admin", "reviewer", "returning_officer", "auditor");
  const e = await currentElection(org.id);
  if (!e) return null;
  const rows = await caseRows(org.id, e.id);
  return (
    <>
      <AdminNav user={u} />
      <h1>Claims and counterclaims</h1>
      <p className="lede">Under the guidelines, claims and counterclaims on screening are sent to {org.contacts.email ?? "the Committee"} by email only. Log each one here with the email attached, then record the ruling.</p>
      <div className="actions"><Link className="btn primary" href="/admin/cases/new">Log a claim or counterclaim</Link></div>
      <div className="tablewrap"><table>
        <thead><tr><th>Case</th><th>Received</th><th>From</th><th>Concerning</th><th>Subject</th><th>Status</th></tr></thead>
        <tbody>
          {rows.length === 0 && <tr><td colSpan={6} className="muted">No cases logged.</td></tr>}
          {rows.map((c) => (
            <tr key={c.id}>
              <td className="mono"><Link href={`/admin/cases/${c.id}`}>{c.case_no}</Link><div className="small muted">{c.kind === "claim" ? "Claim" : `Counterclaim to ${c.related_no}`}</div></td>
              <td className="small">{fmtDateTime(c.received_at, org.time_zone)}<div className="muted">by {c.received_via}</div></td>
              <td>{c.claimant_name}</td>
              <td>{c.candidate ?? "–"}{c.serial_no && <div className="small muted">{c.serial_no}</div>}</td>
              <td>{c.subject}</td>
              <td><span className={`pill ${c.state === "ruled" ? "verified" : c.state === "withdrawn" ? "closed" : "pending"}`}>{STATE[c.state]}{c.state === "ruled" && c.ruling_outcome ? `: ${OUTCOMES[c.ruling_outcome]}` : ""}</span></td>
            </tr>))}
        </tbody>
      </table></div>
    </>
  );
}
