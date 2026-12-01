import Link from "next/link";
import { notFound } from "next/navigation";
import { getOrg } from "@/lib/request";
import { publicNotice } from "@/lib/notices";
import { fmtDateTime } from "@/lib/time";
import { RichText } from "@/components/RichText";
import { sql } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function NoticePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const org = await getOrg();
  const n = await publicNotice(org.id, id);
  if (!n) notFound();
  const [replacement] = n.state === "superseded"
    ? await sql<{ id: string }[]>`select id from notices where supersedes_id = ${n.id} and state = 'published' limit 1`
    : [];
  return (
    <article>
      <p className="small"><Link href="/notices">← All notices</Link></p>
      <h1>{n.title}</h1>
      <p className="small muted">Published {fmtDateTime(n.publish_at ?? n.created_at, org.time_zone)}{n.version > 1 ? ` · Version ${n.version}` : ""}</p>
      {n.state === "withdrawn" && <div className="alert bad"><strong>This notice has been withdrawn.</strong> {n.withdrawn_reason}</div>}
      {n.state === "superseded" && (
        <div className="alert warn">This notice has been replaced{replacement ? <> by a <Link href={`/notices/${replacement.id}`}>newer version</Link></> : ""}.</div>
      )}
      <div className="card"><RichText text={n.body} /></div>
    </article>
  );
}
