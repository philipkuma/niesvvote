import { sql } from "@/lib/db";
import { getOrg, hasRole, requireStaff } from "@/lib/request";
import { AdminNav } from "@/components/AdminNav";
import { fmtDate, fmtDateTime } from "@/lib/time";
import { feeDecision } from "../actions";

export const dynamic = "force-dynamic";

type Row = {
  id: string; state: string; amount_kobo: string; payer_name: string; bank_reference: string; paid_on: Date; created_at: Date;
  decision_note: string | null; decided_at: Date | null; serial_no: string; membership_no: string; member_name: string; decider: string | null;
};

const naira = (k: string) => new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN" }).format(Number(k) / 100);

export default async function Fees({ searchParams }: { searchParams: Promise<{ ok?: string; e?: string }> }) {
  const org = await getOrg();
  const u = await requireStaff("fee_verifier", "election_admin", "auditor");
  const { ok, e } = await searchParams;
  const canDecide = hasRole(u, "fee_verifier");
  const rows = await sql<Row[]>`
    select p.id, p.state, p.amount_kobo, p.payer_name, p.bank_reference, p.paid_on, p.created_at, p.decision_note, p.decided_at,
           f.serial_no, m.membership_no, concat_ws(' ', m.title, m.first_name, m.last_name) as member_name, s.full_name as decider
    from fee_payments p join nomination_forms f on f.id = p.nomination_form_id join members m on m.id = p.member_id
    left join staff_users s on s.id = p.decided_by
    where p.organisation_id = ${org.id}
    order by (p.state = 'pending') desc, p.created_at`;
  return (
    <>
      <AdminNav user={u} />
      <h1>Fee verification</h1>
      {ok && <div className="alert ok">Payment {ok}.</div>}
      {e && <div className="alert bad">{e}</div>}
      <p className="muted">Check each receipt against the bank statement before verifying. Verifying releases the member&apos;s nomination form.</p>
      {rows.length === 0 && <p className="muted">No payments yet.</p>}
      {rows.map((r) => (
        <div className="card" key={r.id}>
          <p><strong>{r.member_name}</strong> ({r.membership_no}) · form <span className="mono">{r.serial_no}</span> <span className={`pill ${r.state}`}>{r.state}</span></p>
          <dl className="kv small">
            <dt>Amount due</dt><dd>{naira(r.amount_kobo)}</dd>
            <dt>Payer</dt><dd>{r.payer_name}</dd>
            <dt>Reference</dt><dd className="mono">{r.bank_reference}</dd>
            <dt>Paid on</dt><dd>{fmtDate(r.paid_on, org.time_zone)}</dd>
            <dt>Submitted</dt><dd>{fmtDateTime(r.created_at, org.time_zone)}</dd>
            {r.decided_at && <><dt>Decision</dt><dd>{r.decider}, {fmtDateTime(r.decided_at, org.time_zone)}{r.decision_note ? `: ${r.decision_note}` : ""}</dd></>}
          </dl>
          <p><a href={`/api/admin/fees/${r.id}/proof`} target="_blank" rel="noopener">View receipt</a></p>
          {r.state === "pending" && canDecide && (
            <form action={feeDecision}>
              <input type="hidden" name="id" value={r.id} />
              <label htmlFor={`note-${r.id}`}>Note <span className="hint">Required when rejecting; the member sees it.</span></label>
              <input id={`note-${r.id}`} name="note" type="text" maxLength={300} />
              <div className="actions">
                <button className="btn primary" name="decision" value="verified" type="submit">Verify payment</button>
                <button className="btn danger" name="decision" value="rejected" type="submit">Reject</button>
              </div>
            </form>
          )}
        </div>
      ))}
    </>
  );
}
