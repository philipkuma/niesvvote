import Link from "next/link";
import { getOrg, hasRole, isOwner, requireStaff } from "@/lib/request";
import { AdminNav } from "@/components/AdminNav";
import { currentElection, phases } from "@/lib/elections";
import { exceptions, freezeBlocks, frozenRegister, liveRegister, registerHistory, sharedGroups, totals, voterCount } from "@/lib/register";
import { fmtDateTime, toLocalInput } from "@/lib/time";
import { decideExceptionAction, decideFreezeAction, proposeFreezeAction, requestExceptionAction, reviewSharedAction, saveSettingsAction } from "./actions";

export const dynamic = "force-dynamic";

const OK: Record<string, string> = {
  settings: "Register settings saved.", reviewed: "Shared contact reviewed.", proposed: "Register proposed for freezing. A second Committee member now approves it.",
  frozen: "The voter register is frozen.", rejected: "The proposed register was rejected.", exception: "Exception requested. A second Committee member approves it.",
  exception_approved: "Exception approved and applied to the register.", exception_rejected: "Exception rejected.",
};
const PUB: Record<string, string> = {
  self_check: "Self-check only: each member sees only whether they are on the register",
  members: "Signed-in members can view the register (name, membership number, branch)",
  public: "Anyone can view the register (name, membership number, branch)",
};

export default async function RegisterPage({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string }> }) {
  const { e: err, ok } = await searchParams;
  const org = await getOrg();
  const u = await requireStaff("election_admin", "register_officer", "returning_officer", "auditor");
  const e = await currentElection(org.id);
  if (!e) return null;
  const [t, groups, live, frozen, history, blocks, ph] = await Promise.all([
    totals(org.id, e.id), sharedGroups(org.id, e.id), liveRegister(e.id), frozenRegister(e.id), registerHistory(e.id), freezeBlocks(org, e), phases(org.id, e.id),
  ]);
  const [ex, frozenCount] = frozen ? await Promise.all([exceptions(frozen.id), voterCount(frozen.id)]) : [[], 0];
  const pubPhase = ph.find((p) => p.code === "register_publication");
  const isAdmin = hasRole(u, "election_admin");
  const isOfficer = hasRole(u, "election_admin", "register_officer");
  const isApprover = hasRole(u, "election_admin", "returning_officer");
  const owner = isOwner(u);
  const cutoff = e.financial_cutoff_at;
  const n = (x: number) => x.toLocaleString("en-NG");

  return (
    <>
      <AdminNav user={u} />
      <h1>Voter register</h1>
      {ok && OK[ok] && <div className="alert ok" role="status">{OK[ok]}</div>}
      {err && <div className="alert bad" role="alert">{err}</div>}

      <div className="card">
        <div className="stats">
          <div className="stat"><b>{frozen ? n(frozenCount) : n(t.voters)}</b><span>{frozen ? "Voters on the frozen register" : "Voters now (active, financial)"}</span></div>
          <div className="stat"><b>{n(t.not_financial)}</b><span>Active, not financial</span></div>
          <div className="stat"><b>{n(t.voters_without_email)}</b><span>Voters without email</span></div>
          <div className="stat"><b>{n(t.shared_email_groups + t.shared_phone_groups)}</b><span>Shared emails or phones</span></div>
        </div>
        <p className="small muted" style={{ marginTop: 14 }}>
          Status: <strong>{frozen ? `frozen ${fmtDateTime(frozen.decided_at, org.time_zone)}` : live ? "proposed for freezing, awaiting approval" : "open"}</strong>.
          {" "}Financial-status cut-off: <strong>{cutoff ? fmtDateTime(cutoff, org.time_zone) : "not set"}</strong>{cutoff && new Date() > cutoff ? " (passed: no financial-status changes or new members)" : ""}.
          {pubPhase?.starts_at && <> Publication in the timetable: {fmtDateTime(pubPhase.starts_at, org.time_zone)} to {fmtDateTime(pubPhase.ends_at, org.time_zone)}.</>}
        </p>
        {frozen && <div className="actions"><a className="btn secondary small" href="/api/admin/register.csv">Download the frozen register (CSV)</a></div>}
      </div>

      <h2>Settings</h2>
      <form action={saveSettingsAction} className="card">
        <div className="grid two">
          <div>
            <label htmlFor="cutoff">Financial-status cut-off <span className="hint">After this, no financial-status change is approved and imports only correct contact details.</span></label>
            <input id="cutoff" name={frozen ? undefined : "cutoff"} type="datetime-local" defaultValue={cutoff ? toLocalInput(cutoff, org.time_zone) : ""} disabled={!isAdmin || !!frozen} />
            {frozen && cutoff && <input type="hidden" name="cutoff" value={toLocalInput(cutoff, org.time_zone)} />}
          </div>
          <div>
            <label htmlFor="publication">How members see the register</label>
            <select id="publication" name="publication" defaultValue={e.register_publication ?? "members"} disabled={!isAdmin}>
              {Object.entries(PUB).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>
        </div>
        <p className="small muted">Every member can always check their own status in their portal. Contact details are never shown.</p>
        {isAdmin && <div className="actions"><button className="btn secondary" type="submit">Save settings</button></div>}
      </form>

      <h2 id="shared">Shared emails and phone numbers</h2>
      <div className="card">
        <p className="small" style={{ marginTop: 0 }}>Members who share an email cannot each receive their own sign-in code, and members who share a device will trip the one-device rule when voting. Review each group before the freeze: contact the members, correct a record on the <Link href="/admin/members">Members</Link> page, or note that it is understood.</p>
        {groups.length === 0 ? <p className="muted">None.</p> : (
          <ul className="doclist">{groups.map((g) => (
            <li key={`${g.kind}${g.hash}`}>
              <div>
                <strong>{g.kind === "email" ? "Email" : "Phone"}:</strong> <span className="mono">{g.value}</span>
                <div className="small">{g.members.map((m, i) => <span key={m.id}>{i > 0 && "; "}<Link href={`/admin/members/${m.id}`}>{m.name}</Link> ({m.membership_no}{m.financial ? "" : ", not financial"})</span>)}</div>
                {g.reviewed && <div className="small muted">Reviewed by {g.reviewed.by}, {fmtDateTime(g.reviewed.at, org.time_zone)}: {g.reviewed.note}</div>}
              </div>
              {!g.reviewed && isOfficer && !frozen ? (
                <form action={reviewSharedAction} className="docupload">
                  <input type="hidden" name="kind" value={g.kind} /><input type="hidden" name="hash" value={g.hash} />
                  <input type="text" name="note" required maxLength={1000} placeholder="What was decided" aria-label="Review note" style={{ flex: "1 1 220px" }} />
                  <button className="btn secondary small" type="submit">Mark reviewed</button>
                </form>
              ) : g.reviewed ? <span className="pill verified">Reviewed</span> : <span className="pill pending">Not reviewed</span>}
            </li>))}</ul>
        )}
      </div>

      <h2>Freeze</h2>
      <div className="card">
        {frozen ? (
          <p style={{ margin: 0 }}>Frozen with <strong>{n(frozen.totals.voters)}</strong> voters on {fmtDateTime(frozen.decided_at, org.time_zone)}. Fingerprint <span className="mono" title={frozen.entries_sha256}>{frozen.entries_sha256.slice(0, 16)}</span>. Changes now need an exception, below.</p>
        ) : live ? (
          <>
            <p>Proposed by {history.find((h) => h.id === live.id)?.proposer} on {fmtDateTime(live.proposed_at, org.time_zone)} with <strong>{n(live.totals.voters)}</strong> voters (fingerprint <span className="mono">{live.entries_sha256.slice(0, 16)}</span>).</p>
            <dl className="kv small">
              <dt>Active members</dt><dd>{n(live.totals.members_active)}</dd><dt>Financial (voters)</dt><dd>{n(live.totals.voters)}</dd>
              <dt>Not financial</dt><dd>{n(live.totals.not_financial)}</dd><dt>Inactive records</dt><dd>{n(live.totals.inactive)}</dd>
              <dt>Voters without email</dt><dd>{n(live.totals.voters_without_email)}</dd><dt>Voters with no email or phone</dt><dd>{n(live.totals.voters_without_contact)}</dd>
              <dt>Shared contact groups</dt><dd>{live.totals.shared_email_groups} email, {live.totals.shared_phone_groups} phone (all reviewed)</dd>
            </dl>
            {isApprover && (live.proposed_by !== u.id || owner) ? (
              <form action={decideFreezeAction}>
                <input type="hidden" name="register_id" value={live.id} />
                <label htmlFor="fnote">Note <span className="hint">Required if you reject it</span></label>
                <textarea id="fnote" name="note" style={{ minHeight: 70 }} />
                <div className="actions"><button className="btn primary" type="submit" name="decision" value="approve">Approve and freeze</button>
                  <button className="btn secondary" type="submit" name="decision" value="reject">Reject</button></div>
                {live.proposed_by === u.id && <p className="small muted">You proposed this freeze. As the owner you may approve it; this is recorded.</p>}
              </form>
            ) : <p className="small muted">Another Committee member (returning officer or election administrator) approves the freeze.</p>}
          </>
        ) : (
          <>
            {blocks.length > 0 ? <ul className="checklist">{blocks.map((b) => <li key={b} className="todo">{b}</li>)}</ul>
              : <p>Everything is ready. Proposing takes a snapshot of the {n(t.voters)} voters; a second person then approves the freeze.</p>}
            {isOfficer && <form action={proposeFreezeAction}><button className="btn primary" type="submit" disabled={blocks.length > 0}>Propose the register for freezing</button></form>}
          </>
        )}
        {history.filter((h) => h.state === "rejected").length > 0 && (
          <details style={{ marginTop: 12 }}><summary className="small">Rejected proposals</summary>
            <ul className="small">{history.filter((h) => h.state === "rejected").map((h) => <li key={h.id}>{fmtDateTime(h.proposed_at, org.time_zone)} by {h.proposer}: rejected by {h.decider} ({h.decision_note})</li>)}</ul></details>
        )}
      </div>

      {frozen && (
        <>
          <h2 id="exceptions">Exceptions after the freeze</h2>
          <div className="card">
            <p className="small" style={{ marginTop: 0 }}>Adding or removing a voter after the freeze needs a reason and a second person&rsquo;s approval. Every exception appears in the final audit report.</p>
            {ex.length > 0 && (
              <div className="tablewrap"><table>
                <thead><tr><th>Member</th><th>Change</th><th>Reason</th><th>Status</th><th></th></tr></thead>
                <tbody>{ex.map((x) => (
                  <tr key={x.id}>
                    <td>{x.name}<div className="small muted">{x.membership_no}</div></td>
                    <td>{x.action === "add" ? "Add" : "Remove"}</td>
                    <td className="small">{x.reason}<div className="muted">{x.requester}, {fmtDateTime(x.requested_at, org.time_zone)}</div></td>
                    <td><span className={`pill ${x.state === "approved" ? "verified" : x.state === "pending" ? "pending" : "rejected"}`}>{x.state}</span>{x.decider && <div className="small muted">{x.decider}{x.owner_override ? " (owner)" : ""}</div>}</td>
                    <td>{x.state === "pending" && isApprover && (x.requested_by !== u.id || owner) && (
                      <form action={decideExceptionAction} className="docupload">
                        <input type="hidden" name="exception_id" value={x.id} />
                        <input type="text" name="note" placeholder="Note" aria-label="Decision note" style={{ flex: "1 1 120px" }} />
                        <button className="btn primary small" type="submit" name="decision" value="approve">Approve</button>
                        <button className="btn secondary small" type="submit" name="decision" value="reject">Reject</button>
                      </form>)}</td>
                  </tr>))}</tbody>
              </table></div>
            )}
            {isOfficer && (
              <form action={requestExceptionAction} style={{ marginTop: 14 }}>
                <div className="grid three">
                  <div><label htmlFor="xno">Membership number</label><input id="xno" name="membership_no" type="text" required autoComplete="off" /></div>
                  <div><label htmlFor="xaction">Change</label><select id="xaction" name="action"><option value="add">Add to the register</option><option value="remove">Remove from the register</option></select></div>
                  <div><label htmlFor="xreason">Reason and evidence</label><input id="xreason" name="reason" type="text" required maxLength={1000} /></div>
                </div>
                <div className="actions"><button className="btn secondary" type="submit">Request exception</button></div>
              </form>
            )}
          </div>
        </>
      )}

      <h2>Ballot list for the National Council</h2>
      <div className="card">
        <p style={{ marginTop: 0 }}>A PDF of every cleared candidate per office in ballot order (alphabetical by surname), with photographs and sponsors, taken from approved screening decisions.</p>
        <a className="btn secondary" href="/api/admin/ballot-list.pdf">Download the ballot list (PDF)</a>
      </div>
    </>
  );
}
