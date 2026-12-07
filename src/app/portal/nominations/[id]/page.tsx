import Link from "next/link";
import { notFound } from "next/navigation";
import { getOrg, requireMember } from "@/lib/request";
import { currentElection, draftingCloses, phases, positions } from "@/lib/elections";
import { canEditOnline, feePaymentsForForm, formForMember, missingRequired } from "@/lib/nominations";
import { fmtDate, fmtDateTime } from "@/lib/time";
import { memberError } from "@/lib/messages";
import { saveNominationParties, submitNomination, takeBackNomination, uploadFeeProof, uploadNominationDoc } from "../../actions";
import { currentFiles, endorsementsForForm, fileSpecs, NOMINATION_FILE_MB, readiness, ROLE_LABEL, submissionWindow } from "@/lib/submission";
import { FileField } from "@/components/FileField";

export const dynamic = "force-dynamic";

function fmtNaira(kobo?: number | string) {
  return new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN" }).format(Number(kobo ?? 0) / 100);
}

export default async function NominationPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ e?: string; ok?: string }> }) {
  const { id } = await params;
  const { e: errCode, ok } = await searchParams;
  const org = await getOrg();
  const m = await requireMember();
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const form = await formForMember(org.id, m.id, id);
  const e = await currentElection(org.id);
  if (!form || !e || form.election_id !== e.id) notFound();
  const ph = await phases(org.id, e.id);
  const pos = (await positions(org.id, e.id)).find((p) => p.id === form.position_id)!;
  const payments = await feePaymentsForForm(org.id, form.id);
  const pendingOrVerified = payments.find((p) => p.state !== "rejected");
  const closes = draftingCloses(pos, ph);
  const submission = ph.find((p) => p.code === "nomination_submission");
  const missing = form.mode === "online" ? missingRequired(e, form.draft_data, m) : [];
  const err = memberError(errCode);
  const available = form.state === "issued" || form.state === "draft";
  const locked = form.state === "awaiting_sponsors" || form.state === "submitted";
  const sub = submissionWindow(ph);
  const specs = fileSpecs(e, form.mode);
  const [files, endorsements] = await Promise.all([currentFiles(form.id), endorsementsForForm(form.id)]);
  const liveEndorsements = endorsements.filter((x) => x.state === "pending" || x.state === "confirmed").sort((a, b) => a.role.localeCompare(b.role)).reverse();
  const lastDecline = endorsements.find((x) => x.state === "declined");
  const ready = available ? await readiness(org, e, form, m) : null;

  return (
    <>
      <Link className="back" href="/portal">Back to my portal</Link>
      <h1>Nomination form {form.serial_no}</h1>
      <p className="lede">Office of {pos.title}</p>
      {err && <div className="alert bad" role="alert">{err}</div>}
      {ok === "saved" && <div className="alert ok" role="status">Your answers have been saved.</div>}
      {ok === "uploaded" && <div className="alert ok" role="status">Document uploaded.</div>}
      {ok === "parties" && <div className="alert ok" role="status">Saved. Check the names in the checklist below.</div>}
      {ok === "sent" && <div className="alert ok" role="status">Your form has been sent to your sponsor and co-sponsor. We have emailed them, and we will email you when they respond.</div>}
      {ok === "taken_back" && <div className="alert ok" role="status">Your form is back with you. Make your changes, then submit again.</div>}
      {ok === "fee" && <div className="alert ok" role="status">Your payment details have been received. The Committee will verify them and release your form.</div>}

      <div className="card">
        <dl className="kv">
          <dt>Serial no.</dt><dd className="mono">{form.serial_no}</dd>
          <dt>Method</dt><dd>{form.mode === "online" ? "Complete online" : "Download and upload"}</dd>
          <dt>Issued</dt><dd>{form.issued_at ? fmtDateTime(form.issued_at, org.time_zone) : "Not yet: awaiting fee verification"}</dd>
          {submission?.starts_at && <><dt>Submission</dt><dd>{fmtDate(submission.starts_at, org.time_zone)} to {fmtDateTime(submission.ends_at, org.time_zone)}</dd></>}
        </dl>
        {submission?.date_note && <p className="timeline-note">{submission.date_note}</p>}
      </div>

      {e.fee.required && (
        <>
          <h2>Nomination fee</h2>
          {pendingOrVerified ? (
            <div className="card">
              <p>Payment of {fmtNaira(pendingOrVerified.amount_kobo)} (reference <span className="mono">{pendingOrVerified.bank_reference}</span>, paid {fmtDate(pendingOrVerified.paid_on, org.time_zone)}):{" "}
                <span className={`pill ${pendingOrVerified.state}`}>{pendingOrVerified.state === "verified" ? "Verified" : "Awaiting verification"}</span></p>
            </div>
          ) : (
            <div className="card">
              {payments[0]?.state === "rejected" && (
                <div className="alert bad">Your last payment proof was not accepted{payments[0].decision_note ? `: ${payments[0].decision_note}` : "."} Upload a new proof below.</div>
              )}
              <p>Pay <strong>{fmtNaira(e.fee.amount_kobo)}</strong> by bank transfer:</p>
              <dl className="kv">
                <dt>Bank</dt><dd>{e.fee.bank?.name || "To be announced"}</dd>
                <dt>Account name</dt><dd>{e.fee.bank?.account_name || "-"}</dd>
                <dt>Account number</dt><dd className="mono">{e.fee.bank?.account_number || "-"}</dd>
                <dt>Narration</dt><dd className="mono">{form.serial_no}</dd>
              </dl>
              {e.fee.instructions && <p className="small muted">{e.fee.instructions}</p>}
              <form action={uploadFeeProof} encType="multipart/form-data">
                <input type="hidden" name="form_id" value={form.id} />
                <label htmlFor="payer_name">Name on the paying account</label>
                <input id="payer_name" name="payer_name" type="text" required maxLength={200} />
                <label htmlFor="bank_reference">Bank or transfer reference</label>
                <input id="bank_reference" name="bank_reference" type="text" required maxLength={100} />
                <label htmlFor="paid_on">Date paid</label>
                <input id="paid_on" name="paid_on" type="date" required />
                <label htmlFor="proof">Payment receipt <span className="hint">PDF, JPG or PNG, up to 5 MB</span></label>
                <input id="proof" name="proof" type="file" accept="application/pdf,image/jpeg,image/png" required />
                <div className="actions"><button className="btn primary" type="submit">Submit payment proof</button></div>
              </form>
            </div>
          )}
        </>
      )}

      <h2>Your form</h2>
      {!available && !locked ? (
        <p className="muted">Your form will be available here once the Committee verifies your payment.</p>
      ) : form.mode === "download_upload" ? (
        <div className="card">
          <p>Download your pre-filled form, print it, complete every section and get it signed by you, your sponsor, co-sponsor and agent. Then upload the signed scan below.</p>
          <div className="actions"><a className="btn secondary" href={`/api/nominations/${form.id}/pdf`}>Download form (PDF)</a></div>
          {available && (
            <form action={saveNominationParties} style={{ marginTop: 18 }}>
              <input type="hidden" name="form_id" value={form.id} />
              <p className="small muted" style={{ marginTop: 0 }}>Enter the membership numbers of the people named on your signed form. Your sponsor and co-sponsor will be asked to confirm online.</p>
              <div className="grid three">
                {(["sponsor", "cosponsor", "agent"] as const).map((r) => (
                  <div key={r}>
                    <label htmlFor={`${r}_membership_no`}>{ROLE_LABEL[r]}&rsquo;s membership number</label>
                    <input id={`${r}_membership_no`} name={`${r}_membership_no`} type="text" autoComplete="off" maxLength={30}
                      defaultValue={String(form.draft_data[`${r}_membership_no`] ?? "")} />
                  </div>
                ))}
              </div>
              <div className="actions"><button className="btn secondary" type="submit">Save and check</button></div>
            </form>
          )}
        </div>
      ) : (
        <div className="card">
          {missing.length === 0
            ? <p><span className="pill verified">All required fields complete</span></p>
            : <details><summary>{missing.length} required field{missing.length === 1 ? "" : "s"} still to complete</summary><ul className="small">{missing.map((x) => <li key={x}>{x}</li>)}</ul></details>}
          <div className="actions">
            {canEditOnline(form, pos, ph) && <Link className="btn primary" href={`/portal/nominations/${form.id}/edit`}>{form.state === "issued" ? "Start the form" : "Continue the form"}</Link>}
            <a className="btn secondary" href={`/api/nominations/${form.id}/pdf`}>{locked ? "Download your form (PDF)" : "Download a copy (PDF)"}</a>
          </div>
        </div>
      )}

      {form.state === "submitted" && (
        <div className="card" style={{ borderColor: "var(--ok-line, #9CC9AE)" }}>
          <h2 style={{ marginTop: 0 }}>Nomination submitted</h2>
          <p>Your sponsor and co-sponsor have both confirmed. The Electoral Committee will screen nominations after the closing date.</p>
          <dl className="kv">
            <dt>Submitted</dt><dd>{form.submitted_at ? fmtDateTime(form.submitted_at, org.time_zone) : "-"}</dd>
            <dt>Reference</dt><dd className="mono">{form.submission_hash?.slice(0, 16).toUpperCase()}</dd>
          </dl>
        </div>
      )}

      {form.state === "awaiting_sponsors" && (
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Waiting for your sponsors</h2>
          <p>Your form was sent for confirmation on {form.sent_for_confirmation_at ? fmtDateTime(form.sent_for_confirmation_at, org.time_zone) : "-"}. It is submitted once both confirm{closes ? <>, which must happen by <strong>{fmtDateTime(closes, org.time_zone)}</strong></> : ""}.</p>
          <ul className="checklist">
            {liveEndorsements.map((x) => (
              <li key={x.id} className={x.state === "confirmed" ? "done" : ""}>
                <strong>{ROLE_LABEL[x.role]}:</strong> {x.name} ({x.membership_no}) – {x.state === "confirmed" ? `confirmed ${x.decided_at ? fmtDateTime(x.decided_at, org.time_zone) : ""}` : "not yet confirmed"}
              </li>
            ))}
          </ul>
          <form action={takeBackNomination}>
            <input type="hidden" name="form_id" value={form.id} />
            <p className="small muted">Need to change something? Taking the form back cancels both requests, including any confirmation already given. You then submit again.</p>
            <button className="btn secondary" type="submit">Take the form back to edit</button>
          </form>
        </div>
      )}

      {lastDecline && form.state === "draft" && (
        <div className="alert bad" role="status">{ROLE_LABEL[lastDecline.role]} {lastDecline.name} declined on {lastDecline.decided_at ? fmtDateTime(lastDecline.decided_at, org.time_zone) : ""}: &ldquo;{lastDecline.decline_reason}&rdquo;. Name someone else or speak to them, then submit again.</div>
      )}

      {(available || locked) && specs.length > 0 && (
        <>
          <h2 id="documents">Documents</h2>
          <div className="card">
            <p className="small muted" style={{ marginTop: 0 }}>Photographs as JPG or PNG; other documents as PDF, JPG or PNG. Up to {NOMINATION_FILE_MB} MB each.</p>
            <ul className="doclist">
              {specs.map((s) => {
                const f = files.find((x) => x.kind === s.key);
                return (
                  <li key={s.key}>
                    <div>
                      <strong>{s.label}</strong>{!s.required && <span className="muted"> (if applicable)</span>}
                      {s.hint && <div className="small muted">{s.hint}</div>}
                      <div className="small">{f
                        ? <><span className="pill verified">Uploaded</span> <a href={`/api/nominations/${form.id}/files/${f.id}`}>View</a> · {fmtDateTime(f.uploaded_at, org.time_zone)}</>
                        : s.required ? <span className="pill pending">Needed</span> : <span className="muted">Not uploaded</span>}</div>
                    </div>
                    {available && (
                      <form action={uploadNominationDoc} encType="multipart/form-data" className="docupload">
                        <input type="hidden" name="form_id" value={form.id} />
                        <input type="hidden" name="kind" value={s.key} />
                        <FileField id={`file-${s.key}`} name="file" maxMb={NOMINATION_FILE_MB} label={s.label}
                          accept={s.accept === "image" ? "image/jpeg,image/png" : "application/pdf,image/jpeg,image/png"} />
                        <button className="btn secondary small" type="submit">{f ? "Replace" : "Upload"}</button>
                      </form>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        </>
      )}

      {available && ready && (
        <>
          <h2>Submit</h2>
          <div className="card">
            <ul className="checklist">
              {!ready.windowOpen && <li className="todo">Submission {sub.opens && new Date() < sub.opens ? `opens ${fmtDateTime(sub.opens, org.time_zone)}` : "is closed"}.</li>}
              {ready.candidateBlocks.map((b) => <li key={b} className="todo">{b}</li>)}
              {form.mode === "online" && <li className={ready.missingFields.length ? "todo" : "done"}>{ready.missingFields.length ? `${ready.missingFields.length} required field${ready.missingFields.length === 1 ? "" : "s"} to complete` : "Every required field is complete"}</li>}
              <li className={ready.missingFiles.length ? "todo" : "done"}>{ready.missingFiles.length ? `Still to upload: ${ready.missingFiles.map((f) => f.label.toLowerCase()).join("; ")}` : "Every required document is uploaded"}</li>
              {ready.parties.map((p) => (
                <li key={p.role} className={p.problems.length ? "todo" : "done"}>
                  <strong>{ROLE_LABEL[p.role]}:</strong> {p.member ? `${[p.member.title, p.member.first_name !== "-" ? p.member.first_name : null, p.member.last_name].filter(Boolean).join(" ")} (${p.member.membership_no}, ${p.member.grade ?? "no grade"})` : p.entered || "not named yet"}
                  {p.problems.length > 0 && <div className="small">{p.problems.join(" ")}</div>}
                </li>
              ))}
            </ul>
            <p className="small muted">Sponsors must be Fellows who are financial members. The names above come from the register; check they are the people you mean.</p>
            {ready.ready ? (
              <form action={submitNomination}>
                <input type="hidden" name="form_id" value={form.id} />
                <label className="check"><input type="checkbox" name="declare" required /> I confirm the information on this form is correct, and I consent to my nomination by the sponsor and co-sponsor named above.</label>
                <div className="actions"><button className="btn primary" type="submit">Submit and send to my sponsors</button></div>
                <p className="small muted">Your form is locked while your sponsors respond. It counts as submitted once both confirm{closes ? `, by ${fmtDateTime(closes, org.time_zone)}` : ""}.</p>
              </form>
            ) : <p className="muted" style={{ marginBottom: 0 }}>The submit button appears when everything above is ticked.</p>}
          </div>
        </>
      )}
    </>
  );
}
