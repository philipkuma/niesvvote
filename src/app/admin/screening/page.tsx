import Link from "next/link";
import { getOrg, hasRole, isOwner, requireStaff } from "@/lib/request";
import { AdminNav } from "@/components/AdminNav";
import { currentElection } from "@/lib/elections";
import { listEntries, lists, screeningRows } from "@/lib/screening";
import { fmtDateTime } from "@/lib/time";
import { prepareListAction } from "./actions";

export const dynamic = "force-dynamic";

const OK: Record<string, string> = {
  provisional_pending: "The provisional list has been prepared and sent for approval under Notices.",
  provisional_published: "The provisional list is published on the portal.",
  final_pending: "The final list has been prepared and sent for approval under Notices.",
  final_published: "The final list is published on the portal.",
};

export default async function Screening({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string }> }) {
  const { e: err, ok } = await searchParams;
  const org = await getOrg();
  const u = await requireStaff("election_admin", "reviewer", "returning_officer", "auditor");
  const e = await currentElection(org.id);
  if (!e) return <><AdminNav user={u} /><p>No election.</p></>;
  const [rows, ls, prov, fin] = await Promise.all([screeningRows(org.id, e.id), lists(e.id), listEntries(org.id, e, "provisional"), listEntries(org.id, e, "final")]);
  const decided = rows.filter((r) => r.outcome).length;
  const canList = hasRole(u, "election_admin", "returning_officer");
  const status = (r: (typeof rows)[number]) =>
    r.outcome ? (r.outcome === "eligible" ? "Eligible" : "Ineligible")
      : r.review_state === "recommended" ? `Recommended ${r.recommendation}, awaiting approval`
      : r.open_clarifications ? "Awaiting candidate's clarification" : r.answered_clarifications ? "Clarification answered" : "To screen";
  return (
    <>
      <AdminNav user={u} />
      <h1>Screening</h1>
      {ok && OK[ok] && <div className="alert ok" role="status">{OK[ok]}</div>}
      {err && <div className="alert bad" role="alert">{err}</div>}
      <div className="card"><div className="stats">
        <div className="stat"><b>{rows.length}</b><span>Submitted nominations</span></div>
        <div className="stat"><b>{rows.filter((r) => r.review_state === "recommended").length}</b><span>Awaiting approval</span></div>
        <div className="stat"><b>{decided}</b><span>Decided</span></div>
        <div className="stat"><b>{rows.filter((r) => r.outcome === "eligible").length}</b><span>Eligible</span></div>
      </div></div>

      <h2>Queue</h2>
      <div className="tablewrap"><table>
        <thead><tr><th>Serial</th><th>Candidate</th><th>Office</th><th>Submitted</th><th>Status</th></tr></thead>
        <tbody>
          {rows.length === 0 && <tr><td colSpan={5} className="muted">No submitted nominations yet.</td></tr>}
          {rows.map((r) => (
            <tr key={r.id}>
              <td className="mono"><Link href={`/admin/nominations/${r.id}`}>{r.serial_no}</Link></td>
              <td>{r.candidate}<div className="small muted">{r.membership_no}{r.channel === "email" ? " · received by email" : ""}</div></td>
              <td>{r.position}</td>
              <td className="small">{r.submitted_at ? fmtDateTime(r.submitted_at, org.time_zone) : "–"}</td>
              <td><span className={`pill ${r.outcome === "eligible" ? "verified" : r.outcome ? "rejected" : r.review_state ? "pending" : "draft"}`}>{status(r)}</span></td>
            </tr>))}
        </tbody>
      </table></div>
      <p className="small"><Link href="/admin/nominations/record">Record a nomination received by email</Link></p>

      <h2>Candidate lists</h2>
      <div className="card">
        <p>The lists include every nomination with an approved <strong>eligible</strong> decision{rows.length - decided > 0 ? <>. <strong>{rows.length - decided}</strong> submitted nomination{rows.length - decided === 1 ? " is" : "s are"} not yet decided</> : ""}. A list is published as a notice{isOwner(u) ? "; as the owner you publish it directly" : " after a second person approves it under Notices"}.</p>
        <p className="small muted">Provisional list: {prov.length} candidate{prov.length === 1 ? "" : "s"}. Final list (with sponsors): {fin.length}.</p>
        {canList && (
          <div className="actions">
            <form action={prepareListAction}><input type="hidden" name="kind" value="provisional" /><button className="btn primary" type="submit" disabled={!prov.length}>Prepare provisional list</button></form>
            <form action={prepareListAction}><input type="hidden" name="kind" value="final" /><button className="btn secondary" type="submit" disabled={!fin.length}>Prepare final list</button></form>
          </div>
        )}
        {ls.length > 0 && (
          <div className="tablewrap" style={{ marginTop: 16 }}><table>
            <thead><tr><th>List</th><th>Candidates</th><th>Prepared</th><th>Notice</th><th>Fingerprint</th></tr></thead>
            <tbody>{ls.map((l) => (
              <tr key={l.id}>
                <td>{l.kind === "provisional" ? "Provisional" : "Final"}{l.version > 1 ? ` (revision ${l.version - 1})` : ""}</td>
                <td>{l.entries.length}</td>
                <td className="small">{fmtDateTime(l.created_at, org.time_zone)}</td>
                <td><Link href={`/admin/notices/${l.notice_id}`}><span className={`pill ${l.notice_state}`}>{l.notice_state.replace("_", " ")}</span></Link></td>
                <td className="mono small" title={l.entries_sha256}>{l.entries_sha256.slice(0, 12)}</td>
              </tr>))}</tbody>
          </table></div>
        )}
      </div>
    </>
  );
}
