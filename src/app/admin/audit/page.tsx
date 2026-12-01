import { sql } from "@/lib/db";
import { verifyAuditChain } from "@/lib/audit";
import { getOrg, requireStaff } from "@/lib/request";
import { AdminNav } from "@/components/AdminNav";
import { fmtDateTime } from "@/lib/time";

export const dynamic = "force-dynamic";

export default async function Audit() {
  const org = await getOrg();
  const u = await requireStaff("auditor", "election_admin");
  const chain = await verifyAuditChain();
  const rows = await sql<{ seq: string; occurred_at: Date; actor_type: string; actor_name: string | null; action: string; target_type: string | null; reason: string | null; detail: Record<string, unknown>; ip: string | null }[]>`
    select a.seq, a.occurred_at, a.actor_type,
      coalesce(s.full_name, concat_ws(' ', m.first_name, m.last_name)) as actor_name,
      a.action, a.target_type, a.reason, a.detail, host(a.ip) as ip
    from audit_events a
    left join staff_users s on a.actor_type = 'staff' and s.id = a.actor_id
    left join members m on a.actor_type = 'member' and m.id = a.actor_id
    where a.organisation_id = ${org.id} order by a.seq desc limit 300`;
  return (
    <>
      <AdminNav user={u} />
      <h1>Audit log</h1>
      <div className={`alert ${chain.ok ? "ok" : "bad"}`}>
        {chain.ok ? `Hash chain intact across ${chain.checked} events.` : `Hash chain broken at event ${chain.brokenAt}. Escalate immediately.`}
      </div>
      <p className="muted small">Showing the latest 300 events. The log is append-only and each event is chained to the previous one.</p>
      <div className="tablewrap">
        <table>
          <thead><tr><th>#</th><th>Time (WAT)</th><th>Actor</th><th>Action</th><th>Detail</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.seq}>
                <td className="mono small">{r.seq}</td>
                <td className="small">{fmtDateTime(r.occurred_at, org.time_zone)}</td>
                <td className="small">{r.actor_name ?? r.actor_type}<div className="muted">{r.ip ?? ""}</div></td>
                <td className="mono small">{r.action}</td>
                <td className="small">{r.reason && <div>Reason: {r.reason}</div>}{Object.keys(r.detail).length > 0 && <code>{JSON.stringify(r.detail)}</code>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
