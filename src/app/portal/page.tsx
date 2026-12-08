import Link from "next/link";
import { getOrg, requireMember } from "@/lib/request";
import { currentElection, issuanceWindow, phases, positions } from "@/lib/elections";
import { allowedModes, candidateIssuanceBlocks, formsForMember } from "@/lib/nominations";
import { fmtDate, fmtDateTime } from "@/lib/time";
import { memberError } from "@/lib/messages";
import { requestForm } from "./actions";
import { sponsorRequests } from "@/lib/submission";
import { registerStatus } from "@/lib/register";

export const dynamic = "force-dynamic";

const STATE_LABEL: Record<string, string> = {
  awaiting_fee: "Awaiting fee verification", issued: "Issued", draft: "Draft in progress", awaiting_sponsors: "With your sponsors",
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
  const requests = await sponsorRequests(org.id, m.id);
  const reg = e ? await registerStatus(e.id, m.id) : { frozen: false, onRegister: false };
  const showRegister = !!e && e.register_publication !== "self_check";
  const waiting = requests.filter((r) => r.state === "pending" && r.form_state === "awaiting_sponsors");

  const voting = ph.find((p) => p.code === "voting");
  const issuance = ph.find((p) => p.code === "nomination_issuance");
  const isFellow = (e?.candidate_eligibility.grades ?? []).some((g) => g.toLowerCase() === (m.grade ?? "").toLowerCase());
  const canStand = blocks.length === 0;
  const showNominations = !!e && (canStand || forms.length > 0);

  return (
    <>
      <div className="page-head">
        <h1>Welcome, {m.title ? `${m.title} ` : ""}{m.first_name !== "-" ? `${m.first_name} ` : ""}{m.last_name}</h1>
        <p className="muted">Membership ID {m.membership_no}{m.grade ? `, ${m.grade}` : ""}{m.branch ? `, ${m.branch} branch` : ""}</p>
      </div>

      {err && <div className="alert bad" role="alert">{err}</div>}

      {waiting.length > 0 && (
        <div className="card" style={{ borderColor: "var(--warn)", marginBottom: 24 }}>
          <h2 style={{ marginTop: 0 }}>You have been named as a sponsor</h2>
          <p>{waiting.map((r) => `${r.candidate} (${r.role === "sponsor" ? "sponsor" : "co-sponsor"})`).join(", ")} {waiting.length === 1 ? "is" : "are"} waiting for you to confirm or decline.</p>
          <div className="actions"><Link className="btn primary" href={waiting.length === 1 ? `/portal/sponsorships/${waiting[0].id}` : "/portal/sponsorships"}>Review {waiting.length === 1 ? "the request" : "the requests"}</Link></div>
        </div>
      )}
      {waiting.length === 0 && requests.length > 0 && <p className="small"><Link href="/portal/sponsorships">Your sponsorship responses</Link></p>}

      {e && (
        <>
          <h2 style={{ marginTop: 0 }}>Your part in this election</h2>
          <div className="grid two">
            <div className="card">
              <h3>Voting</h3>
              {reg.frozen ? (
                reg.onRegister
                  ? <p>You are on the <strong>final voter register</strong>, so you can vote.{voting?.starts_at && <> Voting is online from <strong>{fmtDateTime(voting.starts_at, org.time_zone)}</strong> to <strong>{fmtDateTime(voting.ends_at, org.time_zone)}</strong>.</>}</p>
                  : <p>You are not on the final voter register, so you cannot vote in this election. If you believe this is wrong, contact the Electoral Committee.</p>
              ) : m.is_financial ? (
                <p>You are on the list of financial members, so you can vote.
                  {voting?.starts_at && <> Voting is online from <strong>{fmtDateTime(voting.starts_at, org.time_zone)}</strong> to <strong>{fmtDateTime(voting.ends_at, org.time_zone)}</strong>.</>}
                  {" "}The Electoral Committee will send voting instructions before then.</p>
              ) : (
                <p>Your record does not show you as a professional financial member, so you are not on the list of voters. If you have paid your dues, contact the Electoral Committee to have your record checked.</p>
              )}
              {showRegister && <p className="small"><Link href="/register">View the voter register</Link></p>}
            </div>
            <div className="card">
              <h3>Standing for office</h3>
              {canStand ? (
                <p>You can obtain a nomination form for {pos.map((p) => p.title).join(" or ")}.
                  {issuance?.ends_at && (now > issuance.ends_at
                    ? <> Issuing of nomination forms closed on <strong>{fmtDateTime(issuance.ends_at, org.time_zone)}</strong>.</>
                    : <> Forms are issued until <strong>{fmtDateTime(issuance.ends_at, org.time_zone)}</strong>.</>)}</p>
              ) : isFellow ? (
                <p>Nominations are open to Fellows who are financial members. Your record does not show you as financial, so you cannot obtain a nomination form. If you have paid your dues, contact the Electoral Committee.</p>
              ) : (
                <p>Nominations for {pos.map((p) => p.title).join(" or ")} are open to Fellows only, so there is nothing you need to do here.
                  {m.is_financial ? " Your part is to vote." : ""}</p>
              )}
            </div>
          </div>
        </>
      )}

      {showNominations && e && (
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
                {!canStand ? null : !open ? (
                  <p className="muted">{w.closes && now > w.closes ? `Issuing of nomination forms closed on ${fmtDateTime(w.closes, org.time_zone)}.` : "Nomination forms are not being issued at the moment."}</p>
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
                                ? "Fill in each part in the portal. Your answers save automatically as you type."
                                : "Print, complete and sign the form, then upload a scan of it."}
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

      <h2>Your membership record</h2>
      <div className="card">
        <dl className="kv">
          <dt>Membership ID</dt><dd>{m.membership_no}</dd>
          <dt>Category</dt><dd>{m.grade ?? "Not recorded"}</dd>
          <dt>Branch</dt><dd>{m.branch ?? "Not recorded"}</dd>
          <dt>Email</dt><dd>{m.email ?? "Not recorded"}</dd>
          <dt>Telephone</dt><dd>{m.phone ?? "Not recorded"}</dd>
          <dt>Financial status</dt>
          <dd>{m.is_financial ? "Financial member" : "Not shown as financial"}{m.financial_as_of ? ` (as of ${fmtDate(m.financial_as_of, org.time_zone)})` : ""}</dd>
        </dl>
        <p className="small muted">If any of these details are wrong, contact the Electoral Committee. Only the Committee can change your record.</p>
      </div>
    </>
  );
}
