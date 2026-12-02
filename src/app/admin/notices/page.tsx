import Link from "next/link";
import { sql } from "@/lib/db";
import { getOrg, requireStaff } from "@/lib/request";
import { AdminNav } from "@/components/AdminNav";
import type { Notice } from "@/lib/notices";
import { fmtDateTime } from "@/lib/time";

export const dynamic = "force-dynamic";
const OK: Record<string, string> = { created: "Draft created.", saved: "Draft saved.", submitted: "Sent for approval.", published: "Published.", returned: "Returned to draft.", withdrawn: "Withdrawn." };

export default async function AdminNotices({ searchParams }: { searchParams: Promise<{ ok?: string }> }) {
  const org = await getOrg();
  const u = await requireStaff();
  const { ok } = await searchParams;
  const rows = await sql<(Notice & { author: string | null; approver: string | null })[]>`
    select n.*, a.full_name as author, b.full_name as approver from notices n
    left join staff_users a on a.id = n.authored_by left join staff_users b on b.id = n.approved_by
    where n.organisation_id = ${org.id}
    order by case n.state when 'pending_approval' then 0 when 'draft' then 1 when 'published' then 2 else 3 end, n.updated_at desc`;
  return (
    <>
      <AdminNav user={u} />
      <h1>Notices, guidelines and FAQs</h1>
      {ok && OK[ok] && <div className="alert ok">{OK[ok]}</div>}
      <p>Notices and guidelines are published only after a second person approves them; the owner can publish directly. Help and FAQ content is published directly by editors. Published content cannot be edited; publish a new version instead.</p>
      <div className="actions"><Link className="btn primary" href="/admin/notices/new">New notice</Link></div>
      <div className="tablewrap" style={{ marginTop: 12 }}>
        <table>
          <thead><tr><th>Title</th><th>Type</th><th>Status</th><th>Author / approver</th><th>Updated</th></tr></thead>
          <tbody>
            {rows.map((n) => (
              <tr key={n.id}>
                <td><Link href={`/admin/notices/${n.id}`}>{n.title}</Link>{n.version > 1 && <span className="muted small"> v{n.version}</span>}</td>
                <td>{n.kind}</td>
                <td><span className={`pill ${n.state}`}>{n.state.replace("_", " ")}</span></td>
                <td className="small">{n.author ?? "System import"}{n.approver ? ` / ${n.approver}` : ""}</td>
                <td className="small">{fmtDateTime(n.updated_at, org.time_zone)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
