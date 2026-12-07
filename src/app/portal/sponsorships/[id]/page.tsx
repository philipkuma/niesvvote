import Link from "next/link";
import { notFound } from "next/navigation";
import { getOrg, requireMember } from "@/lib/request";
import { currentElection, phases, positions } from "@/lib/elections";
import { requestForSponsor, ROLE_LABEL, submissionWindow } from "@/lib/submission";
import { fmtDateTime } from "@/lib/time";
import { memberError } from "@/lib/messages";
import { decideSponsorship } from "../../actions";

export const dynamic = "force-dynamic";

export default async function SponsorshipRequest({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ e?: string; ok?: string }> }) {
  const { id } = await params;
  const { e: errCode, ok } = await searchParams;
  const org = await getOrg();
  const m = await requireMember(`/portal/sponsorships/${id}`);
  const e = await currentElection(org.id);
  const r = await requestForSponsor(org.id, m.id, id);
  if (!r || !e) notFound();
  const closes = submissionWindow(await phases(org.id, e.id), (await positions(org.id, e.id)).find((p) => p.id === r.position_id)).closes;
  const err = memberError(errCode);
  const role = ROLE_LABEL[r.role].toLowerCase();
  const d = r.locked_data ?? {};
  const has = (v: unknown) => v === true || (typeof v === "string" && v.trim() !== "");
  const show = e.nomination_form.sections.map((s) => ({ ...s, fields: s.fields.filter((f) => has(d[f.key])) })).filter((s) => s.fields.length > 0);
  const paperOnly = show.every((s) => s.fields.every((f) => f.key.endsWith("_membership_no")));
  const val = (v: unknown) => (v === true ? "Yes" : v === false ? "No" : String(v ?? "").trim() || "–");
  const pending = r.state === "pending" && r.form_state === "awaiting_sponsors";

  return (
    <>
      <Link className="back" href="/portal/sponsorships">All sponsorship requests</Link>
      <h1>{r.candidate}</h1>
      <p className="lede">Nomination for the office of {r.position} · form {r.serial_no} · you are named as <strong>{role}</strong></p>
      {err && <div className="alert bad" role="alert">{err}</div>}
      {ok === "confirmed" && <div className="alert ok" role="status">Thank you. Your confirmation has been recorded and the candidate has been told.</div>}
      {ok === "declined" && <div className="alert ok" role="status">You have declined. The candidate has been told and given your reason.</div>}

      {pending ? (
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Your response</h2>
          <p>Read the form below, then confirm or decline{closes ? <>. Respond by <strong>{fmtDateTime(closes, org.time_zone)}</strong></> : ""}.</p>
          <form action={decideSponsorship}>
            <input type="hidden" name="id" value={r.id} />
            <input type="hidden" name="decision" value="confirm" />
            <label className="check"><input type="checkbox" name="declare" required /> I, {[m.title, m.first_name !== "-" ? m.first_name : null, m.last_name].filter(Boolean).join(" ")} ({m.membership_no}), {r.role === "sponsor" ? "nominate" : "support the nomination of"} {r.candidate} ({r.candidate_no}) for the office of {r.position}, as {role}.</label>
            <div className="actions"><button className="btn primary" type="submit">Confirm as {role}</button></div>
          </form>
          <details style={{ marginTop: 16 }}>
            <summary>Decline instead</summary>
            <form action={decideSponsorship}>
              <input type="hidden" name="id" value={r.id} />
              <input type="hidden" name="decision" value="decline" />
              <label htmlFor="reason">Reason <span className="hint">Shown to the candidate</span></label>
              <textarea id="reason" name="reason" required maxLength={500} style={{ minHeight: 80 }} />
              <div className="actions"><button className="btn secondary" type="submit">Decline</button></div>
            </form>
          </details>
        </div>
      ) : (
        <div className="card"><p style={{ margin: 0 }}>
          {r.state === "confirmed" ? `You confirmed this nomination on ${r.decided_at ? fmtDateTime(r.decided_at, org.time_zone) : ""}.`
            : r.state === "declined" ? `You declined this nomination on ${r.decided_at ? fmtDateTime(r.decided_at, org.time_zone) : ""}.`
            : "This request is no longer waiting for you."}
        </p></div>
      )}

      <h2>The nomination form</h2>
      {paperOnly && <p className="muted">This candidate is using the printed form, which you should have signed. The portal records only who the sponsor, co-sponsor and agent are.</p>}
      {show.map((s) => (
        <div className="card" key={s.key}>
          <h3 style={{ marginTop: 0 }}>{s.title}</h3>
          <dl className="answers">
            {s.fields.map((f) => <div key={f.key}><dt>{f.label}</dt><dd>{val(d[f.key])}</dd></div>)}
          </dl>
        </div>
      ))}
    </>
  );
}
