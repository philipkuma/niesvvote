import { sql } from "@/lib/db";
import { getOrg, requireStaff } from "@/lib/request";
import { currentElection, phases } from "@/lib/elections";
import { AdminNav } from "@/components/AdminNav";
import { fmtDateTime } from "@/lib/time";

export const dynamic = "force-dynamic";

export default async function AdminHome({ searchParams }: { searchParams: Promise<{ denied?: string }> }) {
  const org = await getOrg();
  const u = await requireStaff();
  const { denied } = await searchParams;
  const e = await currentElection(org.id);
  const [counts] = await sql<{ members: number; financial: number; no_email: number; no_contact: number; forms: number; awaiting_fee: number; pending_fees: number; pending_notices: number }[]>`
    select
      (select count(*)::int from members where organisation_id = ${org.id} and status = 'active') as members,
      (select count(*)::int from members where organisation_id = ${org.id} and status = 'active' and is_financial) as financial,
      (select count(*)::int from members where organisation_id = ${org.id} and status = 'active' and coalesce(email,'') = '') as no_email,
      (select count(*)::int from members where organisation_id = ${org.id} and status = 'active' and coalesce(email,'') = '' and coalesce(phone,'') = '') as no_contact,
      (select count(*)::int from nomination_forms where organisation_id = ${org.id}) as forms,
      (select count(*)::int from nomination_forms where organisation_id = ${org.id} and state = 'awaiting_fee') as awaiting_fee,
      (select count(*)::int from fee_payments where organisation_id = ${org.id} and state = 'pending') as pending_fees,
      (select count(*)::int from notices where organisation_id = ${org.id} and state = 'pending_approval') as pending_notices`;
  const ph = e ? await phases(org.id, e.id) : [];
  const open = ph.filter((p) => p.status === "open");
  return (
    <>
      <h1>Committee dashboard</h1>
      <AdminNav user={u} />
      {denied && <div className="alert bad">Your role does not allow that action.</div>}
      {!u.password_changed_at && <div className="alert warn">You are using a temporary password. <a href="/admin/password">Change it now</a>.</div>}
      {e && <p className="lede">{e.title} <span className={`pill ${e.status === "draft" ? "draft" : "published"}`}>{e.status}</span></p>}
      {e?.status === "draft" && <div className="alert warn">The election configuration has not been formally approved. Confirm the dates marked in the timetable before nominations open.</div>}
      <div className="grid two">
        <div className="card"><h3 style={{ marginTop: 0 }}>Members</h3>
          <dl className="kv">
            <dt>Active</dt><dd>{counts.members}</dd><dt>Financial</dt><dd>{counts.financial}</dd>
            <dt>No email</dt><dd>{counts.no_email}</dd><dt>No email or phone</dt><dd>{counts.no_contact}</dd>
          </dl>
          <p className="small muted">Members without an email cannot receive email codes. Members with neither cannot sign in.</p>
        </div>
        <div className="card"><h3 style={{ marginTop: 0 }}>Work queues</h3>
          <dl className="kv">
            <dt>Forms issued or requested</dt><dd>{counts.forms}</dd>
            <dt>Awaiting fee</dt><dd>{counts.awaiting_fee}</dd>
            <dt>Fee proofs to verify</dt><dd>{counts.pending_fees}</dd>
            <dt>Notices awaiting approval</dt><dd>{counts.pending_notices}</dd>
          </dl>
        </div>
      </div>
      <h2>Open phases</h2>
      {open.length === 0 ? <p className="muted">No phase is open right now.</p> :
        open.map((p) => <p key={p.id}>{p.label}: until {fmtDateTime(p.ends_at, org.time_zone)}</p>)}
    </>
  );
}
