import Link from "next/link";
import { notFound } from "next/navigation";
import { sql } from "@/lib/db";
import { getOrg, hasRole, isOwner, requireStaff } from "@/lib/request";
import { AdminNav } from "@/components/AdminNav";
import { RichText } from "@/components/RichText";
import { DIRECT_PUBLISH_KINDS, type Notice } from "@/lib/notices";
import { editNotice, noticeTransition } from "../../actions";

export const dynamic = "force-dynamic";

function toLocalInput(d: Date | null) {
  if (!d) return "";
  // WAT is UTC+1 with no daylight saving.
  return new Date(new Date(d).getTime() + 3600_000).toISOString().slice(0, 16);
}

export default async function NoticeAdmin({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ e?: string }> }) {
  const { id } = await params;
  const { e } = await searchParams;
  const org = await getOrg();
  const u = await requireStaff();
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const [n] = await sql<Notice[]>`select * from notices where id = ${id} and organisation_id = ${org.id}`;
  if (!n) notFound();
  const canEdit = hasRole(u, "content_editor", "election_admin");
  const canApprove = hasRole(u, "content_approver");
  const owner = isOwner(u);
  const isAuthor = n.authored_by === u.id && !owner;
  const direct = DIRECT_PUBLISH_KINDS.includes(n.kind) || owner;

  return (
    <>
      <AdminNav user={u} />
      <h1>{n.title}</h1>
      <p><span className={`pill ${n.state}`}>{n.state.replace("_", " ")}</span> <span className="muted small">{n.kind} · version {n.version}</span></p>
      {e && <div className="alert bad">{e}</div>}

      {n.state === "draft" && canEdit ? (
        <form action={editNotice} className="card">
          <input type="hidden" name="id" value={n.id} />
          <label htmlFor="title">Title</label>
          <input id="title" name="title" type="text" defaultValue={n.title} required maxLength={200} />
          <label htmlFor="body">Body</label>
          <textarea id="body" name="body" defaultValue={n.body} required style={{ minHeight: 320 }} />
          <label htmlFor="publish_at">Publish at (WAT)</label>
          <input id="publish_at" name="publish_at" type="datetime-local" defaultValue={toLocalInput(n.publish_at)} />
          <label className="check"><input type="checkbox" name="pinned" defaultChecked={n.pinned} /> <span>Pinned</span></label>
          <div className="actions"><button className="btn secondary" type="submit">Save draft</button></div>
        </form>
      ) : (
        <div className="card prose"><RichText text={n.body} /></div>
      )}

      <div className="actions">
        {n.state === "draft" && canEdit && direct && (
          <form action={noticeTransition}><input type="hidden" name="id" value={n.id} /><input type="hidden" name="op" value="publish" />
            <button className="btn primary" type="submit">Publish</button></form>
        )}
        {n.state === "draft" && canEdit && !direct && (
          <form action={noticeTransition}><input type="hidden" name="id" value={n.id} /><input type="hidden" name="op" value="submit" />
            <button className="btn primary" type="submit">Send for approval</button></form>
        )}
        {n.state === "pending_approval" && canApprove && (
          isAuthor ? <p className="muted">You last edited this, so another approver must publish it.</p> : (
            <form action={noticeTransition}><input type="hidden" name="id" value={n.id} /><input type="hidden" name="op" value="approve" />
              <button className="btn primary" type="submit">Approve and publish</button></form>
          )
        )}
        {n.state === "published" && canEdit && <Link className="btn secondary" href={`/admin/notices/new?supersedes=${n.id}`}>Publish a new version</Link>}
      </div>

      {(n.state === "pending_approval" && canApprove || n.state === "published" && (canApprove || (direct && canEdit))) && (
        <form action={noticeTransition} className="card">
          <input type="hidden" name="id" value={n.id} />
          <input type="hidden" name="op" value={n.state === "published" ? "withdraw" : "return"} />
          <label htmlFor="reason">{n.state === "published" ? "Withdraw this notice" : "Return to the author"} <span className="hint">Reason (shown in the audit log{n.state === "published" ? " and to the public" : ""})</span></label>
          <input id="reason" name="reason" type="text" required maxLength={300} />
          <div className="actions"><button className="btn danger" type="submit">{n.state === "published" ? "Withdraw" : "Return to draft"}</button></div>
        </form>
      )}
    </>
  );
}
