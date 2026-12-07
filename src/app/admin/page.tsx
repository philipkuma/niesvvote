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
  const [counts] = await sql<{ members: number; financial: number; no_email: number; no_contact: number; forms: number; awaiting_fee: number; submitted: number; pending_fees: number; pending_notices: number }[]>`
    select
      (select count(*)::int from members where organisation_id = ${org.id} and status = 'active') as members,
      (select count(*)::int from members where organisation_id = ${org.id} and status = 'active' and is_financial) as financial,
      (select count(*)::int from members where organisation_id = ${org.id} and status = 'active' and coalesce(email,'') = '') as no_email,
      (select count(*)::int from members where organisation_id = ${org.id} and status = 'active' and coalesce(email,'') = '' and coalesce(phone,'') = '') as no_contact,
      (select count(*)::int from nomination_forms where organisation_id = ${org.id}) as forms,
      (select count(*)::int from nomination_forms where organisation_id = ${org.id} and state = 'awaiting_fee') as awaiting_fee,
      (select count(*)::int from nomination_forms where organisation_id = ${org.id} and state = 'submitted') as submitted,
      (select count(*)::int from fee_payments where organisation_id = ${org.id} and state = 'pending') as pending_fees,
      (select count(*)::int from notices where organisation_id = ${org.id} and state = 'pending_approval') as pending_notices`;
  const ph = e ? await phases(org.id, e.id) : [];
  const open = ph.filter((p) => p.status === "open");
  return (
    <>
      <AdminNav user={u} />
      <h1>Committee dashboard</h1>
      {denied && <div className="alert bad">Your role does not allow that action.</div>}
      {!u.password_changed_at && <div className="alert warn">You are using a temporary password. <a href="/admin/password">Change it now</a>.</div>}
      {e && <p className="lede">{e.title}</p>}
      <h2>Members</h2>
      <div className="card">
        <div className="stats">
          <div className="stat"><b>{counts.members.toLocaleString("en-NG")}</b><span>Active members</span></div>
          <div className="stat"><b>{counts.financial.toLocaleString("en-NG")}</b><span>Financial</span></div>
          <div className="stat"><b>{counts.no_email.toLocaleString("en-NG")}</b><span>Without email</span></div>
          <a className="stat" href="/admin/members" style={{ textDecoration: "none" }}><b>{counts.no_contact.toLocaleString("en-NG")}</b><span>Cannot sign in (view list)</span></a>
        </div>
        <p className="small muted" style={{ marginTop: 16 }}>Members without an email cannot receive sign-in codes by email. Members with neither email nor telephone cannot sign in.</p>
      </div>
      <h2>Work to do</h2>
      <div className="card">
        <div className="stats">
          <a className="stat" href="/admin/nominations" style={{ textDecoration: "none" }}><b>{counts.forms}</b><span>Nomination forms issued</span></a>
          <a className="stat" href="/admin/nominations" style={{ textDecoration: "none" }}><b>{counts.submitted}</b><span>Nominations submitted</span></a>
          <div className="stat"><b>{counts.pending_notices}</b><span>Notices awaiting approval</span></div>
          {e?.fee.required && <div className="stat"><b>{counts.pending_fees}</b><span>Fee receipts to verify</span></div>}
        </div>
      </div>
      <h2>Open now</h2>
      {open.length === 0 ? <p className="muted">Nothing in the timetable is open right now.</p> : (
        <div className="card"><ul className="plain">
          {open.map((p) => <li key={p.id}><strong>{p.label}</strong> <span className="muted">until {fmtDateTime(p.ends_at, org.time_zone)}</span></li>)}
        </ul></div>
      )}
    </>
  );
}
