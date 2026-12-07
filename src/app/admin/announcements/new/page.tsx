import { requireStaff } from "@/lib/request";
import { AdminNav } from "@/components/AdminNav";
import { newAnnouncement } from "../actions";
import { BODY_HINT } from "@/lib/email-render";

export const dynamic = "force-dynamic";

export default async function NewAnnouncement({ searchParams }: { searchParams: Promise<{ e?: string }> }) {
  const u = await requireStaff("election_admin", "content_editor");
  const { e } = await searchParams;
  return (
    <>
      <AdminNav user={u} />
      <h1>New announcement</h1>
      {e && <div className="alert bad" role="alert">{e}</div>}
      <form action={newAnnouncement} className="card">
        <fieldset style={{ marginTop: 0 }}>
          <legend>Send to</legend>
          <label className="check"><input type="radio" name="audience" value="members" defaultChecked /> Every active member with an email address</label>
          <label className="check"><input type="radio" name="audience" value="voters" /> Voters only <span className="hint">Members on the frozen voter register, for example the voting guidelines. Can be sent once the register is frozen.</span></label>
        </fieldset>
        <label htmlFor="subject">Subject</label>
        <input id="subject" name="subject" type="text" required maxLength={150} />
        <label htmlFor="body">Message <span className="hint">{BODY_HINT}</span></label>
        <textarea id="body" name="body" required style={{ minHeight: 360 }} />
        <div className="actions"><button className="btn primary" type="submit">Save and preview</button></div>
      </form>
    </>
  );
}
