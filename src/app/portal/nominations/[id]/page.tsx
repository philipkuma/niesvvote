import Link from "next/link";
import { notFound } from "next/navigation";
import { getOrg, requireMember } from "@/lib/request";
import { currentElection, draftingCloses, phases, positions } from "@/lib/elections";
import { canEditOnline, feePaymentsForForm, formForMember, missingRequired } from "@/lib/nominations";
import { fmtDate, fmtDateTime } from "@/lib/time";
import { memberError } from "@/lib/messages";
import { uploadFeeProof } from "../../actions";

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

  return (
    <>
      <Link className="back" href="/portal">Back to my portal</Link>
      <h1>Nomination form {form.serial_no}</h1>
      <p className="lede">Office of {pos.title}</p>
      {err && <div className="alert bad" role="alert">{err}</div>}
      {ok === "saved" && <div className="alert ok" role="status">Your answers have been saved.</div>}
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
      {!available ? (
        <p className="muted">Your form will be available here once the Committee verifies your payment.</p>
      ) : form.mode === "download_upload" ? (
        <div className="card">
          <p>Download your pre-filled form, print it, complete every section and get it signed by you, your sponsor, co-sponsor and agent.</p>
          <div className="actions"><a className="btn primary" href={`/api/nominations/${form.id}/pdf`}>Download form (PDF)</a></div>
          <p className="small muted">You will upload the signed copy here when submission opens{closes ? `. Submission closes ${fmtDateTime(closes, org.time_zone)}` : ""}.</p>
        </div>
      ) : (
        <div className="card">
          {missing.length === 0
            ? <p><span className="pill verified">All required fields complete</span></p>
            : <details><summary>{missing.length} required field{missing.length === 1 ? "" : "s"} still to complete</summary><ul className="small">{missing.map((x) => <li key={x}>{x}</li>)}</ul></details>}
          <div className="actions">
            {canEditOnline(form, pos, ph) && <Link className="btn primary" href={`/portal/nominations/${form.id}/edit`}>{form.state === "issued" ? "Start the form" : "Continue the form"}</Link>}
            <a className="btn secondary" href={`/api/nominations/${form.id}/pdf`}>Download a blank copy (PDF)</a>
          </div>
          <p className="small muted">Your answers are saved as a draft. Final submission, and confirmation by your sponsor, co-sponsor and agent, open on the submission date.</p>
        </div>
      )}
    </>
  );
}
