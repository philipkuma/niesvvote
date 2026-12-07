import Link from "next/link";
import { notFound } from "next/navigation";
import { getOrg, isOwner, requireStaff } from "@/lib/request";
import { AdminNav } from "@/components/AdminNav";
import { SendProgress } from "@/components/SendProgress";
import { fmtDateTime } from "@/lib/time";
import { BODY_HINT, renderHtml } from "@/lib/email-render";
import { AUDIENCE_LABEL, audienceSize, emailBrand, failedDeliveries, getBroadcast, progress, senderFor } from "@/lib/broadcasts";
import { saveAnnouncement, startAnnouncement, testAnnouncement } from "../actions";

export const dynamic = "force-dynamic";

const OK: Record<string, string> = {
  saved: "Saved. Send yourself a new test before sending to members.",
  tested: "Test sent. Check your inbox (and spam folder) before sending to members.",
  started: "Sending has started.",
};

export default async function Announcement({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ e?: string; ok?: string }> }) {
  const { id } = await params;
  const { e, ok } = await searchParams;
  const org = await getOrg();
  const u = await requireStaff("election_admin", "content_editor", "auditor");
  const b = await getBroadcast(org.id, id);
  if (!b) notFound();
  const canEdit = u.roles.some((r) => ["org_owner", "election_admin", "content_editor"].includes(r));
  const owner = isOwner(u);
  const [aud, prog, failed] = await Promise.all([audienceSize(org.id, b.audience), progress(b.id), b.state === "sent" ? failedDeliveries(b.id) : Promise.resolve([])]);
  const tested = !!b.test_sent_at && b.test_sent_at >= b.edited_at;
  const from = senderFor(org);
  const preview = renderHtml(b.subject, b.body, emailBrand(org));

  return (
    <>
      <AdminNav user={u} />
      <p className="small"><Link href="/admin/announcements">Email announcements</Link></p>
      <h1>{b.subject}</h1>
      {ok && OK[ok] && <div className="alert ok" role="status">{OK[ok]}</div>}
      {e && <div className="alert bad" role="alert">{e}</div>}

      <div className="card small">
        <p style={{ margin: 0 }}><strong>From:</strong> {from.name} &lt;{from.address}&gt; · <strong>Replies to:</strong> {org.contacts.email ?? "(none)"}</p>
        <p style={{ margin: "6px 0 0" }}><strong>To:</strong> {AUDIENCE_LABEL[b.audience]}: {aud.addresses.toLocaleString("en-NG")} email addresses, one email each</p>
        {b.test_sent_at && <p style={{ margin: "6px 0 0" }}><strong>Last test:</strong> {b.test_sent_to}, {fmtDateTime(b.test_sent_at, org.time_zone)}{tested ? "" : " (before the latest edit)"}</p>}
        {b.started_at && <p style={{ margin: "6px 0 0" }}><strong>Sending started:</strong> {fmtDateTime(b.started_at, org.time_zone)}{b.finished_at ? `; finished ${fmtDateTime(b.finished_at, org.time_zone)}` : ""}</p>}
      </div>

      {b.state === "sending" && (owner ? <SendProgress id={b.id} initial={prog} /> : <div className="card"><p>{prog.sent.toLocaleString("en-NG")} of {prog.total.toLocaleString("en-NG")} sent. The owner is sending this announcement.</p></div>)}
      {b.state === "sent" && (
        <div className="card">
          <p><strong>Sent to {prog.sent.toLocaleString("en-NG")} addresses.</strong>{prog.failed ? ` ${prog.failed.toLocaleString("en-NG")} could not be sent.` : ""}</p>
          {failed.length > 0 && <ul className="small">{failed.map((f) => <li key={f.email}><span className="mono">{f.email}</span>: {f.error}</li>)}</ul>}
        </div>
      )}

      {b.state === "draft" && canEdit && (
        <div className="actions">
          <form action={testAnnouncement}><input type="hidden" name="id" value={b.id} />
            <button className={`btn ${tested ? "secondary" : "primary"}`} type="submit">Send a test to {u.email}</button></form>
        </div>
      )}

      {b.state === "draft" && owner && (
        <form action={startAnnouncement} className="card">
          <input type="hidden" name="id" value={b.id} />
          <h2 style={{ marginTop: 0 }}>Send to members</h2>
          {tested ? (
            <>
              <p>This emails <strong>{aud.addresses.toLocaleString("en-NG")}</strong> addresses and cannot be recalled. Keep this page open while it sends; it takes a few minutes.</p>
              <label htmlFor="confirm">To confirm, type the number of recipients ({aud.addresses})</label>
              <input id="confirm" name="confirm" type="text" inputMode="numeric" required autoComplete="off" style={{ maxWidth: 200 }} />
              <div className="actions"><button className="btn primary" type="submit">Send to {aud.addresses.toLocaleString("en-NG")} members</button></div>
            </>
          ) : <p className="muted">Send yourself a test of the final text first. The send button appears once the test has gone out.</p>}
        </form>
      )}
      {b.state === "draft" && !owner && <p className="muted">Only the owner can send an announcement to members.</p>}

      <h2>Preview</h2>
      <iframe title="Email preview" srcDoc={preview} sandbox="" style={{ width: "100%", maxWidth: 680, height: 900, border: "1px solid var(--line, #DCE0EA)", borderRadius: 12, background: "#F5F6F9" }} />

      {b.state === "draft" && canEdit && (
        <form action={saveAnnouncement} className="card">
          <h2 style={{ marginTop: 0 }}>Edit</h2>
          <input type="hidden" name="id" value={b.id} />
          <label htmlFor="subject">Subject</label>
          <input id="subject" name="subject" type="text" required maxLength={150} defaultValue={b.subject} />
          <label htmlFor="body">Message <span className="hint">{BODY_HINT}</span></label>
          <textarea id="body" name="body" required style={{ minHeight: 420 }} defaultValue={b.body} />
          <div className="actions"><button className="btn secondary" type="submit">Save changes</button></div>
        </form>
      )}
    </>
  );
}
