import Link from "next/link";
import { notFound } from "next/navigation";
import { sql } from "@/lib/db";
import { getOrg, hasRole, isOwner, requireStaff } from "@/lib/request";
import { checklist, clarificationsForForm, evidence, reviewsForForm } from "@/lib/screening";
import { addEmailedDocumentAction, askAction, closeClarificationAction, decideAction, recommendAction, reopenAction } from "@/app/admin/screening/actions";
import { toLocalInput } from "@/lib/time";
import { FileField } from "@/components/FileField";
import { AdminNav } from "@/components/AdminNav";
import { electionById } from "@/lib/elections";
import type { MemberLite, NominationForm } from "@/lib/nominations";
import { currentFiles, endorsementsForForm, fileSpecs, ROLE_LABEL } from "@/lib/submission";
import { fmtDateTime } from "@/lib/time";

export const dynamic = "force-dynamic";

const STATE: Record<string, string> = {
  awaiting_fee: "Awaiting fee", issued: "Issued", draft: "Draft", awaiting_sponsors: "With sponsors", submitted: "Submitted", withdrawn: "Withdrawn", void: "Void",
};
const ESTATE: Record<string, string> = { pending: "Waiting", confirmed: "Confirmed", declined: "Declined", cancelled: "Cancelled" };

const OK: Record<string, string> = {
  recommended: "Recommendation recorded. Another Committee member now approves or returns it.",
  approved: "Screening decision approved.", returned: "Recommendation returned to the reviewer.", reopened: "The decision has been set aside. Screen the nomination again.",
  document: "Document added.", asked: "Clarification requested. The candidate has been emailed.", closed: "Clarification closed.", recorded: "Nomination recorded from email.",
};
const RESULT: Record<string, string> = { met: "Met", not_met: "Not met", na: "Not applicable" };

export default async function NominationDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ e?: string; ok?: string }> }) {
  const { id } = await params;
  const { e: err, ok } = await searchParams;
  const org = await getOrg();
  const u = await requireStaff("election_admin", "reviewer", "auditor", "returning_officer");
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const [f] = await sql<(NominationForm & { position: string })[]>`
    select f.*, p.title as position from nomination_forms f join positions p on p.id = f.position_id where f.id = ${id} and f.organisation_id = ${org.id}`;
  if (!f) notFound();
  const [m] = await sql<MemberLite[]>`select id, membership_no, first_name, last_name, other_names, title, email, phone, grade, branch, is_financial, status from members where id = ${f.member_id}`;
  const e = (await electionById(org.id, f.election_id))!;
  const [files, ends, events] = await Promise.all([
    currentFiles(f.id), endorsementsForForm(f.id),
    sql<{ action: string; occurred_at: Date; actor_type: string; reason: string | null }[]>`
      select action, occurred_at, actor_type, reason from audit_events where target_type = 'nomination_form' and target_id = ${f.id} order by seq`,
  ]);
  const specs = fileSpecs(e, f.mode);
  const [ev, reviews, clars] = await Promise.all([evidence(org, e, f), reviewsForForm(f.id), clarificationsForForm(f.id)]);
  const items = checklist(e);
  const live = reviews.find((r) => r.state === "recommended" || r.state === "approved");
  const canRecommend = hasRole(u, "election_admin", "reviewer");
  const canApprove = hasRole(u, "election_admin", "returning_officer");
  const owner = isOwner(u);
  const clarFiles = new Map(files.filter((x) => x.kind.startsWith("clarification-")).map((x) => [x.kind.slice(14), x.id]));
  const weekAhead = toLocalInput(new Date(Date.now() + 3 * 86400000), org.time_zone);
  const data = (f.locked_data ?? f.draft_data) as Record<string, unknown>;
  const val = (v: unknown) => (v === true ? "Yes" : v === false ? "No" : String(v ?? "").trim() || "–");

  return (
    <>
      <AdminNav user={u} />
      <p className="small"><Link href="/admin/nominations">Nominations</Link></p>
      <h1>{[m.title, m.first_name !== "-" ? m.first_name : null, m.last_name].filter(Boolean).join(" ")}</h1>
      <p className="lede">Form <span className="mono">{f.serial_no}</span> · {f.position} · <span className={`pill ${f.state}`}>{STATE[f.state]}</span></p>

      {ok && OK[ok] && <div className="alert ok" role="status">{OK[ok]}</div>}
      {err && <div className="alert bad" role="alert">{err}</div>}

      <div className="card">
        <dl className="kv">
          {f.channel === "email" && <><dt>Received</dt><dd>By email, recorded by the Committee</dd></>}
          {f.withdrawn_at && <><dt>Withdrawn</dt><dd>{fmtDateTime(f.withdrawn_at, org.time_zone)}{f.withdrawal_reason ? `: ${f.withdrawal_reason}` : ""}</dd></>}
          {f.screening_outcome && <><dt>Screening</dt><dd><span className={`pill ${f.screening_outcome === "eligible" ? "verified" : "rejected"}`}>{f.screening_outcome === "eligible" ? "Eligible" : "Ineligible"}</span> {f.screened_at ? fmtDateTime(f.screened_at, org.time_zone) : ""}</dd></>}
          <dt>Membership</dt><dd>{m.membership_no} · {m.grade ?? "-"} · {m.is_financial ? "financial" : "not financial"} · {m.branch ?? "-"}</dd>
          <dt>Method</dt><dd>{f.mode === "online" ? "Completed online" : "Printed form, signed scan uploaded"}</dd>
          <dt>Issued</dt><dd>{f.issued_at ? fmtDateTime(f.issued_at, org.time_zone) : "-"}</dd>
          <dt>Sent to sponsors</dt><dd>{f.sent_for_confirmation_at ? fmtDateTime(f.sent_for_confirmation_at, org.time_zone) : "-"}</dd>
          <dt>Submitted</dt><dd>{f.submitted_at ? fmtDateTime(f.submitted_at, org.time_zone) : "-"}</dd>
          {f.submission_hash && <><dt>Reference</dt><dd className="mono" title={f.submission_hash}>{f.submission_hash.slice(0, 16).toUpperCase()}</dd></>}
        </dl>
      </div>

      {f.state === "submitted" && (
        <>
          <h2>Screening</h2>
          {ev.flags.length > 0 && (
            <div className="alert warn"><strong>Check these differences between the form and the register:</strong>
              <ul className="small" style={{ margin: "6px 0 0" }}>{ev.flags.map((x) => <li key={x}>{x}</li>)}</ul></div>
          )}

          {live?.state === "approved" && (
            <div className="card">
              <p><strong>Decision: {live.recommendation === "eligible" ? "eligible" : "ineligible"}</strong>. Recommended by {live.recommender} on {fmtDateTime(live.recommended_at, org.time_zone)}; approved by {live.decider}{live.owner_override ? " (owner)" : ""} on {live.decided_at ? fmtDateTime(live.decided_at, org.time_zone) : ""}.</p>
              <p style={{ whiteSpace: "pre-wrap" }}>{live.reason}</p>
              <dl className="answers small">{items.map((i) => <div key={i.key}><dt>{i.label}</dt><dd>{RESULT[live.checklist[i.key]?.result] ?? "–"}{live.checklist[i.key]?.note ? `: ${live.checklist[i.key].note}` : ""}</dd></div>)}</dl>
              {canApprove && (
                <details style={{ marginTop: 14 }}><summary>Set this decision aside</summary>
                  <form action={reopenAction}>
                    <input type="hidden" name="form_id" value={f.id} />
                    <p className="small muted">Use this only when a ruling on a claim or new evidence requires it. The nomination is then screened again.</p>
                    <label htmlFor="rreason">Reason <span className="hint">For example, the case number of the ruling</span></label>
                    <textarea id="rreason" name="reason" required style={{ minHeight: 70 }} />
                    <div className="actions"><button className="btn secondary" type="submit">Set aside</button></div>
                  </form>
                </details>
              )}
            </div>
          )}

          {live?.state === "recommended" && (
            <div className="card">
              <p><strong>Recommended {live.recommendation}</strong> by {live.recommender}, {fmtDateTime(live.recommended_at, org.time_zone)}. Waiting for approval.</p>
              <p style={{ whiteSpace: "pre-wrap" }}>{live.reason}</p>
              <dl className="answers small">{items.map((i) => <div key={i.key}><dt>{i.label}</dt><dd>{RESULT[live.checklist[i.key]?.result] ?? "–"}{live.checklist[i.key]?.note ? `: ${live.checklist[i.key].note}` : ""}</dd></div>)}</dl>
              {canApprove && (live.recommended_by !== u.id || owner) ? (
                <form action={decideAction} style={{ marginTop: 14 }}>
                  <input type="hidden" name="form_id" value={f.id} />
                  <input type="hidden" name="review_id" value={live.id} />
                  <label htmlFor="dnote">Note <span className="hint">Required if you return it</span></label>
                  <textarea id="dnote" name="note" style={{ minHeight: 70 }} />
                  <div className="actions">
                    <button className="btn primary" type="submit" name="decision" value="approve">Approve: {live.recommendation}</button>
                    <button className="btn secondary" type="submit" name="decision" value="return">Return to reviewer</button>
                  </div>
                  {live.recommended_by === u.id && <p className="small muted">You made this recommendation. As the owner you may approve it; this is recorded.</p>}
                </form>
              ) : <p className="small muted">{live.recommended_by === u.id ? "Another Committee member must approve your recommendation." : "A returning officer or election administrator approves recommendations."}</p>}
            </div>
          )}

          {!live && canRecommend && (
            <form action={recommendAction} className="card">
              <input type="hidden" name="form_id" value={f.id} />
              <h3 style={{ marginTop: 0 }}>Checklist</h3>
              <p className="small muted">Record a result for every item. Where the portal can check something, its finding is shown and pre-selected; confirm or change it.</p>
              {items.map((i) => {
                const a = ev.auto[i.key];
                return (
                  <fieldset key={i.key} style={{ margin: "12px 0", padding: "6px 16px 14px" }}>
                    <legend style={{ fontSize: "1rem" }}>{i.label}</legend>
                    {i.hint && <p className="small muted" style={{ margin: "0 0 6px" }}>{i.hint}</p>}
                    {a && <p className="small" style={{ margin: "0 0 6px" }}>Portal check: <span className={`pill ${a.result === "met" ? "verified" : "rejected"}`}>{RESULT[a.result]}</span> {a.detail}</p>}
                    <div style={{ display: "flex", gap: 18, flexWrap: "wrap" }}>
                      {(["met", "not_met", "na"] as const).map((r) => (
                        <label className="check" key={r} style={{ margin: "4px 0" }}><input type="radio" name={`r_${i.key}`} value={r} required defaultChecked={a?.result === r} /> {RESULT[r]}</label>
                      ))}
                    </div>
                    <input type="text" name={`n_${i.key}`} placeholder="Note or evidence (optional)" maxLength={1000} aria-label={`Note for ${i.label}`} />
                  </fieldset>
                );
              })}
              <h3>Recommendation</h3>
              <div style={{ display: "flex", gap: 18 }}>
                <label className="check"><input type="radio" name="recommendation" value="eligible" required /> Eligible</label>
                <label className="check"><input type="radio" name="recommendation" value="ineligible" /> Ineligible</label>
              </div>
              <label htmlFor="reason">Reasons</label>
              <textarea id="reason" name="reason" required maxLength={2000} />
              <div className="actions"><button className="btn primary" type="submit">Record recommendation</button></div>
            </form>
          )}

          <h3>Clarification</h3>
          {clars.length === 0 && <p className="muted small">No clarification requested.</p>}
          {clars.map((c) => (
            <div className="card" key={c.id}>
              <p className="small muted" style={{ marginTop: 0 }}>Asked {fmtDateTime(c.asked_at, org.time_zone)} · respond by {fmtDateTime(c.respond_by, org.time_zone)} · <span className={`pill ${c.state === "open" ? "pending" : c.state === "answered" ? "verified" : "closed"}`}>{c.state}</span></p>
              <p style={{ whiteSpace: "pre-wrap" }}><strong>{c.question}</strong></p>
              {c.response && <><p className="small muted">Response, {c.responded_at ? fmtDateTime(c.responded_at, org.time_zone) : ""}:</p><p style={{ whiteSpace: "pre-wrap" }}>{c.response}</p></>}
              {clarFiles.get(c.id) && <p className="small"><a href={`/api/nominations/${f.id}/files/${clarFiles.get(c.id)}`}>Open the attached document</a></p>}
              {c.state !== "closed" && canRecommend && (
                <form action={closeClarificationAction}><input type="hidden" name="form_id" value={f.id} /><input type="hidden" name="clarification_id" value={c.id} />
                  <button className="btn secondary small" type="submit">Close</button></form>
              )}
            </div>
          ))}
          {canRecommend && (
            <details className="card"><summary>Ask the candidate for a clarification</summary>
              <form action={askAction}>
                <input type="hidden" name="form_id" value={f.id} />
                <label htmlFor="question">Question</label>
                <textarea id="question" name="question" required maxLength={3000} />
                <label htmlFor="respond_by">Respond by <span className="hint">{org.time_zone === "Africa/Lagos" ? "West Africa Time" : org.time_zone}</span></label>
                <input id="respond_by" name="respond_by" type="datetime-local" required defaultValue={weekAhead} style={{ maxWidth: 260 }} />
                <div className="actions"><button className="btn primary" type="submit">Send to candidate</button></div>
              </form>
            </details>
          )}

          {reviews.filter((r) => r.state === "returned" || r.state === "superseded").length > 0 && (
            <details style={{ marginTop: 12 }}><summary className="small">Earlier recommendations</summary>
              <ul className="small">{reviews.filter((r) => r.state === "returned" || r.state === "superseded").map((r) => (
                <li key={r.id}>{fmtDateTime(r.recommended_at, org.time_zone)}: {r.recommendation} by {r.recommender}, {r.state}{r.decision_note ? ` (${r.decision_note})` : ""}</li>))}</ul>
            </details>
          )}
        </>
      )}

      <h2>Sponsors</h2>
      <div className="tablewrap"><table>
        <thead><tr><th>Role</th><th>Member</th><th>Status</th><th>Requested</th><th>Responded</th></tr></thead>
        <tbody>
          {ends.length === 0 && <tr><td colSpan={5} className="muted">Not yet sent to sponsors.</td></tr>}
          {ends.map((x) => (
            <tr key={x.id}>
              <td>{ROLE_LABEL[x.role]}</td>
              <td>{x.name}<div className="small muted">{x.membership_no}</div></td>
              <td><span className={`pill ${x.state}`}>{ESTATE[x.state]}</span>{x.decline_reason && <div className="small">&ldquo;{x.decline_reason}&rdquo;</div>}</td>
              <td className="small">{fmtDateTime(x.requested_at, org.time_zone)}</td>
              <td className="small">{x.decided_at ? fmtDateTime(x.decided_at, org.time_zone) : "–"}</td>
            </tr>))}
        </tbody>
      </table></div>

      <h2>Documents</h2>
      <div className="card"><ul className="doclist">
        {specs.map((s) => {
          const file = files.find((x) => x.kind === s.key);
          return (
            <li key={s.key}><div><strong>{s.label}</strong>{!s.required && <span className="muted"> (if applicable)</span>}</div>
              <div className="small">{file ? <><a href={`/api/nominations/${f.id}/files/${file.id}`}>Open</a> · {fmtDateTime(file.uploaded_at, org.time_zone)} · <span className="mono" title={file.sha256}>{file.sha256.slice(0, 10)}</span></> : <span className="muted">Not uploaded</span>}</div>
            </li>);
        })}
      </ul>
      {f.channel === "email" && hasRole(u, "election_admin", "reviewer") && (
        <form action={addEmailedDocumentAction} encType="multipart/form-data" className="docupload" style={{ marginTop: 14, flexBasis: "100%" }}>
          <input type="hidden" name="form_id" value={f.id} />
          <select name="kind" aria-label="Which document" required style={{ maxWidth: 280 }}>{specs.map((sp) => <option key={sp.key} value={sp.key}>{sp.label}</option>)}</select>
          <FileField id="emailed-doc" name="file" accept="application/pdf,image/jpeg,image/png" maxMb={4} label="Document from the email" />
          <button className="btn secondary small" type="submit">Add document from the email</button>
        </form>
      )}
      </div>

      <h2>Answers{f.locked_data ? " (as sent to sponsors)" : " (draft)"}</h2>
      {e.nomination_form.sections.filter((s) => s.fields.length).map((s) => (
        <div className="card" key={s.key}>
          <h3 style={{ marginTop: 0 }}>{s.title}</h3>
          <dl className="answers">{s.fields.map((x) => <div key={x.key}><dt>{x.label}</dt><dd>{val(data[x.key])}</dd></div>)}</dl>
        </div>
      ))}

      <h2>History</h2>
      <div className="tablewrap"><table>
        <thead><tr><th>When</th><th>What</th><th>By</th></tr></thead>
        <tbody>{events.map((ev, i) => (
          <tr key={i}><td className="small">{fmtDateTime(ev.occurred_at, org.time_zone)}</td><td>{ev.action.replace(/^nomination\./, "").replace(/_/g, " ")}{ev.reason ? `: ${ev.reason}` : ""}</td><td className="small">{ev.actor_type}</td></tr>
        ))}</tbody>
      </table></div>
    </>
  );
}
