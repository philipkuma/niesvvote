import Link from "next/link";
import { sql } from "@/lib/db";
import { getOrg, requireStaff } from "@/lib/request";
import { AdminNav } from "@/components/AdminNav";
import { fmtDateTime } from "@/lib/time";
import { audienceSize } from "@/lib/broadcasts";

export const dynamic = "force-dynamic";

const STATE: Record<string, string> = { draft: "Draft", sending: "Sending", sent: "Sent" };

export default async function Announcements() {
  const org = await getOrg();
  const u = await requireStaff("election_admin", "content_editor", "auditor");
  const aud = await audienceSize(org.id);
  const rows = await sql<{ id: string; subject: string; state: string; created_at: Date; finished_at: Date | null; sent: number; failed: number }[]>`
    select b.id, b.subject, b.state, b.created_at, b.finished_at,
      (select count(*) from broadcast_deliveries d where d.broadcast_id = b.id and d.status = 'sent')::int sent,
      (select count(*) from broadcast_deliveries d where d.broadcast_id = b.id and d.status = 'failed')::int failed
    from broadcasts b where b.organisation_id = ${org.id} order by b.created_at desc`;
  return (
    <>
      <AdminNav user={u} />
      <h1>Email announcements</h1>
      <p>Announcements go either to every active member with an email address ({aud.addresses.toLocaleString("en-NG")} addresses; members who share an address receive one copy), or to voters only once the voter register is frozen.</p>
      <div className="actions"><Link className="btn primary" href="/admin/announcements/new">New announcement</Link></div>
      {rows.length > 0 && (
        <div className="tablewrap"><table>
          <thead><tr><th>Subject</th><th>Status</th><th>Delivered</th><th>Created</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id}>
              <td><Link href={`/admin/announcements/${r.id}`}>{r.subject}</Link></td>
              <td><span className={`pill ${r.state === "sent" ? "published" : r.state === "sending" ? "pending_approval" : "draft"}`}>{STATE[r.state]}</span></td>
              <td className="small">{r.state === "draft" ? "–" : `${r.sent.toLocaleString("en-NG")}${r.failed ? ` (${r.failed} failed)` : ""}`}</td>
              <td className="small">{fmtDateTime(r.created_at, org.time_zone)}</td>
            </tr>))}</tbody>
        </table></div>
      )}
    </>
  );
}
