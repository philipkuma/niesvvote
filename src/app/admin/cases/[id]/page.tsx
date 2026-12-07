import Link from "next/link";
import { notFound } from "next/navigation";
import { sql } from "@/lib/db";
import { getOrg, hasRole, isOwner, requireStaff } from "@/lib/request";
import { AdminNav } from "@/components/AdminNav";
import { caseById, caseFiles, OUTCOMES } from "@/lib/cases";
import { fmtDateTime } from "@/lib/time";
import { FileField } from "@/components/FileField";
import { caseFileAction, decideRulingAction, proposeRulingAction, withdrawCaseAction } from "@/app/admin/screening/actions";

export const dynamic = "force-dynamic";
const STATE: Record<string, string> = { open: "Open", ruling_proposed: "Ruling awaiting approval", ruled: "Ruled", withdrawn: "Withdrawn" };
const OK: Record<string, string> = { logged: "Case logged.", file: "Document added.", proposed: "Ruling recorded. Another Committee member approves it.", ruled: "Ruling approved.", returned: "Ruling sent back.", withdrawn: "Case marked withdrawn." };

export default async function CaseDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ e?: string; ok?: string }> }) {
  const { id } = await params;
  const { e: err, ok } = await searchParams;
  const org = await getOrg();
  const u = await requireStaff("election_admin", "reviewer", "returning_officer", "auditor");
  const c = await caseById(org.id, id);
  if (!c) notFound();
  const [files, events, counters] = await Promise.all([
    caseFiles(c.id),
    sql<{ action: string; occurred_at: Date; reason: string | null; full_name: string | null }[]>`
      select a.action, a.occurred_at, a.reason, s.full_name from audit_events a left join staff_users s on s.id::text = a.actor_id::text
      where a.target_type = 'case' and a.target_id = ${c.id} order by a.seq`,
    sql<{ id: string; case_no: string; state: string }[]>`select id, case_no, state from cases where related_case_id = ${c.id} order by received_at`,
  ]);
  const canWork = hasRole(u, "election_admin", "reviewer", "returning_officer");
  const canRule = hasRole(u, "election_admin", "returning_officer");
  const closed = c.state === "ruled" || c.state === "withdrawn";
  return (
    <>
      <AdminNav user={u} />
      <p className="small"><Link href="/admin/cases">Claims and counterclaims</Link></p>
      <h1>{c.case_no}: {c.subject}</h1>
      <p className="lede">{c.kind === "claim" ? "Claim" : "Counterclaim"} · <span className={`pill ${c.state === "ruled" ? "verified" : c.state === "withdrawn" ? "closed" : "pending"}`}>{STATE[c.state]}</span></p>
      {ok && OK[ok] && <div className="alert ok" role="status">{OK[ok]}</div>}
      {err && <div className="alert bad" role="alert">{err}</div>}
      <div className="card"><dl className="kv">
        <dt>Received</dt><dd>{fmtDateTime(c.received_at, org.time_zone)} by {c.received_via}</dd>
        <dt>From</dt><dd>{c.claimant_name}{c.claimant_contact ? ` · ${c.claimant_contact}` : ""}</dd>
        {c.candidate && <><dt>Concerning</dt><dd><Link href={`/admin/nominations/${c.nomination_form_id}`}>{c.candidate} ({c.serial_no})</Link></dd></>}
        {c.related_no && <><dt>Answers</dt><dd><Link href={`/admin/cases/${c.related_case_id}`}>{c.related_no}</Link></dd></>}
        {counters.length > 0 && <><dt>Counterclaims</dt><dd>{counters.map((x, i) => <span key={x.id}>{i > 0 && ", "}<Link href={`/admin/cases/${x.id}`}>{x.case_no}</Link></span>)}</dd></>}
        <dt>Logged by</dt><dd>{c.logger}, {fmtDateTime(c.created_at, org.time_zone)}</dd>
      </dl>
      <p style={{ whiteSpace: "pre-wrap" }}>{c.summary}</p></div>

      <h2>Documents</h2>
      <div className="card">
        {files.length === 0 && <p className="muted">No documents.</p>}
        <ul className="doclist">{files.map((f) => (
          <li key={f.id}><div><strong>{f.label}</strong><div className="small muted">{fmtDateTime(f.uploaded_at, org.time_zone)} · <span className="mono" title={f.sha256}>{f.sha256.slice(0, 10)}</span></div></div>
            <a href={`/api/admin/cases/${c.id}/files/${f.id}`}>Open</a></li>))}</ul>
        {!closed && canWork && (
          <form action={caseFileAction} encType="multipart/form-data" className="docupload" style={{ marginTop: 12 }}>
            <input type="hidden" name="case_id" value={c.id} />
            <input type="text" name="label" placeholder="What is this document?" required maxLength={200} aria-label="Document description" style={{ flex: "1 1 200px" }} />
            <FileField id="case-file" name="file" accept="application/pdf,image/jpeg,image/png" maxMb={4} label="Case document" />
            <button className="btn secondary small" type="submit">Add</button>
          </form>
        )}
      </div>

      <h2>Ruling</h2>
      {c.ruling ? (
        <div className="card">
          <p><strong>{OUTCOMES[c.ruling_outcome ?? ""]}</strong> · proposed by {c.ruler}{c.ruled_at ? `, ${fmtDateTime(c.ruled_at, org.time_zone)}` : ""}{c.approver ? ` · approved by ${c.approver}${c.owner_override ? " (owner)" : ""}, ${c.approved_at ? fmtDateTime(c.approved_at, org.time_zone) : ""}` : ""}</p>
          <p style={{ whiteSpace: "pre-wrap" }}>{c.ruling}</p>
          {c.state === "ruling_proposed" && canRule && (c.ruled_by !== u.id || isOwner(u)) && (
            <form action={decideRulingAction}>
              <input type="hidden" name="case_id" value={c.id} />
              <label htmlFor="note">Note <span className="hint">Required if you send it back</span></label>
              <textarea id="note" name="note" style={{ minHeight: 70 }} />
              <div className="actions"><button className="btn primary" type="submit" name="decision" value="approve">Approve ruling</button>
                <button className="btn secondary" type="submit" name="decision" value="return">Send back</button></div>
            </form>
          )}
          {c.state === "ruling_proposed" && c.ruled_by === u.id && !isOwner(u) && <p className="small muted">Another Committee member must approve your ruling.</p>}
          {c.state === "ruled" && c.nomination_form_id && c.ruling_outcome !== "dismissed" && c.ruling_outcome !== "struck_out" && (
            <p className="small">If this ruling changes the candidate&rsquo;s screening, open the <Link href={`/admin/nominations/${c.nomination_form_id}`}>nomination</Link> and set the decision aside, citing {c.case_no}.</p>
          )}
        </div>
      ) : c.state === "open" && canRule ? (
        <form action={proposeRulingAction} className="card">
          <input type="hidden" name="case_id" value={c.id} />
          <label htmlFor="outcome">Outcome</label>
          <select id="outcome" name="outcome" required defaultValue=""><option value="" disabled>Choose</option>{Object.entries(OUTCOMES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          <label htmlFor="ruling">Ruling and reasons</label>
          <textarea id="ruling" name="ruling" required maxLength={8000} style={{ minHeight: 160 }} />
          <div className="actions"><button className="btn primary" type="submit">Record ruling for approval</button></div>
        </form>
      ) : <p className="muted">{c.state === "withdrawn" ? "Withdrawn without a ruling." : "No ruling yet."}</p>}

      {!closed && canWork && (
        <details className="card"><summary>Mark as withdrawn by the claimant</summary>
          <form action={withdrawCaseAction}><input type="hidden" name="case_id" value={c.id} />
            <label htmlFor="wreason">Reason</label><textarea id="wreason" name="reason" required style={{ minHeight: 70 }} />
            <div className="actions"><button className="btn secondary" type="submit">Mark withdrawn</button></div></form>
        </details>
      )}

      <h2>History</h2>
      <div className="tablewrap"><table><thead><tr><th>When</th><th>What</th><th>By</th></tr></thead>
        <tbody>{events.map((ev, i) => <tr key={i}><td className="small">{fmtDateTime(ev.occurred_at, org.time_zone)}</td><td>{ev.action.replace(/^case\./, "").replace(/_/g, " ")}{ev.reason ? `: ${ev.reason}` : ""}</td><td className="small">{ev.full_name ?? "–"}</td></tr>)}</tbody>
      </table></div>
    </>
  );
}
