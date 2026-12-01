import Link from "next/link";
import { getOrg, requireMember } from "@/lib/request";
import { currentElection, issuanceWindow, phases, positions } from "@/lib/elections";
import { allowedModes, candidateIssuanceBlocks, formsForMember } from "@/lib/nominations";
import { fmtDate, fmtDateTime } from "@/lib/time";
import { memberError } from "@/lib/messages";
import { requestForm } from "./actions";
import { memberLogout } from "../login/actions";

export const dynamic = "force-dynamic";

const STATE_LABEL: Record<string, string> = {
  awaiting_fee: "Awaiting fee verification", issued: "Issued", draft: "Draft in progress",
  submitted: "Submitted", withdrawn: "Withdrawn", void: "Void",
};

function fmtNaira(kobo?: number) {
  return new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN" }).format((kobo ?? 0) / 100);
}

export default async function Portal({ searchParams }: { searchParams: Promise<{ e?: string }> }) {
  const org = await getOrg();
  const m = await requireMember();
  const { e: errCode } = await searchParams;
  const e = await currentElection(org.id);
  const forms = await formsForMember(org.id, m.id);
  const now = new Date();
  const ph = e ? await phases(org.id, e.id, now) : [];
  const pos = e ? await positions(org.id, e.id) : [];
  const blocks = e ? candidateIssuanceBlocks(e, m) : [];
  const err = memberError(errCode);

  return (
    <>
      <h1>Welcome, {m.title ? `${m.title} ` : ""}{m.first_name} {m.last_name}</h1>
      <div className="card">
        <dl className="kv">
          <dt>Membership no.</dt><dd>{m.membership_no}</dd>
          <dt>Grade</dt><dd>{m.grade ?? "Not recorded"}</dd>
          <dt>Branch</dt><dd>{m.branch ?? "Not recorded"}</dd>
          <dt>Financial status</dt>
          <dd>{m.is_financial ? "Financial member" : "Not shown as financial"}{m.financial_as_of ? ` (as of ${fmtDate(m.financial_as_of, org.time_zone)})` : ""}</dd>
        </dl>
        <p className="small muted">If any of these details are wrong, contact the Electoral Committee. Only the Committee can change your record.</p>
        <form action={memberLogout}><button className="btn secondary small" type="submit">Sign out</button></form>
      </div>

      {err && <div className="alert bad" role="alert">{err}</div>}

      {e && (
        <>
          <h2>Nomination forms</h2>
          {forms.length > 0 && (
            <div className="tablewrap">
              <table>
                <thead><tr><th>Serial no.</th><th>Office</th><th>Method</th><th>Status</th><th></th></tr></thead>
                <tbody>
                  {forms.map((f) => (
                    <tr key={f.id}>
                      <td className="mono">{f.serial_no}</td>
                      <td>{f.position_title}</td>
                      <td>{f.mode === "online" ? "Online" : "Download and upload"}</td>
                      <td><span className={`pill ${f.state}`}>{STATE_LABEL[f.state]}</span></td>
                      <td><Link href={`/portal/nominations/${f.id}`}>Open</Link></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {pos.filter((p) => !forms.some((f) => f.position_id === p.id)).map((p) => {
            const w = issuanceWindow(p, ph);
            const open = !!w.opens && !!w.closes && now >= w.opens && now <= w.closes && p.is_open_for_nomination;
            return (
              <div className="card" key={p.id}>
                <h3 style={{ marginTop: 0 }}>{p.title}</h3>
                <p className="small muted">
                  Forms issued {w.opens ? `from ${fmtDateTime(w.opens, org.time_zone)}` : "on dates to be announced"}
                  {w.closes ? ` to ${fmtDateTime(w.closes, org.time_zone)}` : ""}.
                </p>
                {e.fee.required && (
                  <p className="small">A nomination fee of <strong>{fmtNaira(e.fee.amount_kobo)}</strong> applies
                    {e.fee.gate === "before_submission" ? ", payable before you submit." : ". Your form is released once the Committee verifies your payment."}</p>
                )}
                {blocks.length > 0 ? (
                  <div className="alert warn">
                    <strong>You cannot obtain a form for this office:</strong>
                    <ul>{blocks.map((b) => <li key={b}>{b}</li>)}</ul>
                    If you believe your record is wrong, contact the Electoral Committee.
                  </div>
                ) : !open ? (
                  <p className="muted">Nomination forms are not being issued at the moment.</p>
                ) : (
                  <form action={requestForm}>
                    <input type="hidden" name="position_id" value={p.id} />
                    <fieldset>
                      <legend>How would you like to complete the form?</legend>
                      {allowedModes(e).map((mode, i) => (
                        <label className="check" key={mode}>
                          <input type="radio" name="mode" value={mode} defaultChecked={i === 0} required />
                          <span>
                            {mode === "online" ? "Complete it online" : "Download a pre-filled PDF, then upload the signed copy"}
                            <span className="hint">
                              {mode === "online"
                                ? "Fill in each section in the portal and save as you go. Your sponsor, co-sponsor and agent confirm online."
                                : "Print, complete and sign the form, then upload a scan when submission opens."}
                            </span>
                          </span>
                        </label>
                      ))}
                    </fieldset>
                    <button className="btn primary" type="submit">Obtain nomination form</button>
                  </form>
                )}
              </div>
            );
          })}
        </>
      )}
    </>
  );
}
