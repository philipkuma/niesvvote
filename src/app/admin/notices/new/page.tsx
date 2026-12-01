import { sql } from "@/lib/db";
import { getOrg, requireStaff } from "@/lib/request";
import { AdminNav } from "@/components/AdminNav";
import { newNotice } from "../../actions";
import type { Notice } from "@/lib/notices";

export const dynamic = "force-dynamic";

export default async function NewNotice({ searchParams }: { searchParams: Promise<{ supersedes?: string; e?: string }> }) {
  const org = await getOrg();
  const u = await requireStaff("content_editor", "election_admin");
  const { supersedes, e } = await searchParams;
  const [base] = supersedes && /^[0-9a-f-]{36}$/i.test(supersedes)
    ? await sql<Notice[]>`select * from notices where id = ${supersedes} and organisation_id = ${org.id} and state = 'published'`
    : [];
  return (
    <>
      <AdminNav user={u} />
      <h1>{base ? `New version of "${base.title}"` : "New notice"}</h1>
      {e && <div className="alert bad">{e}</div>}
      <form action={newNotice} className="card">
        {base && <input type="hidden" name="supersedes_id" value={base.id} />}
        <label htmlFor="kind">Type</label>
        <select id="kind" name="kind" defaultValue={base?.kind ?? "notice"}>
          <option value="notice">Notice</option><option value="guideline">Guidelines</option><option value="faq">FAQ</option>
        </select>
        <label htmlFor="title">Title</label>
        <input id="title" name="title" type="text" required defaultValue={base?.title} maxLength={200} />
        <label htmlFor="body">Body <span className="hint">Blank line between paragraphs. Start a line with "## " for a heading or "- " for a bullet.</span></label>
        <textarea id="body" name="body" required style={{ minHeight: 320 }} defaultValue={base?.body} />
        <label htmlFor="publish_at">Publish at <span className="hint">WAT. Leave empty to publish as soon as it is approved.</span></label>
        <input id="publish_at" name="publish_at" type="datetime-local" />
        <label className="check"><input type="checkbox" name="pinned" defaultChecked={base?.pinned} /> <span>Pin to the top of the home page</span></label>
        <div className="actions"><button className="btn primary" type="submit">Save draft</button></div>
      </form>
    </>
  );
}
