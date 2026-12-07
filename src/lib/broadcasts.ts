import { sql, type Tx } from "./db";
import { audit } from "./audit";
import type { Organisation } from "./tenant";
import { renderHtml, renderText, type EmailBrand } from "./email-render";
import { sendEmail, sendEmailBatch } from "./notify";

export type Broadcast = {
  id: string; subject: string; body: string; state: "draft" | "sending" | "sent"; audience: Audience; created_by: string | null; edited_at: Date;
  test_sent_to: string | null; test_sent_at: Date | null; started_by: string | null; started_at: Date | null; finished_at: Date | null; created_at: Date;
};
export type Progress = { total: number; sent: number; failed: number; remaining: number; done: boolean };

export class BroadcastError extends Error {}

const BATCH = 100;
const STALE = "3 minutes";
const GAP_MS = 600; // stays under Resend's per-second request limit

export function emailBrand(org: Organisation): EmailBrand {
  const committee = org.contacts.committee ?? "Electoral Committee";
  const footer = [
    `You are receiving this because you are on the ${org.short_name} register of members.`,
    org.primary_domain ? `Official election website: ${org.primary_domain}.` : "",
    org.contacts.email ? `Questions: ${org.contacts.email}` : "",
  ].filter(Boolean).join(" ");
  return {
    orgName: org.name, committee, footer,
    logoUrl: org.primary_domain && (org.brand.logo_data_url || org.brand.logo_url) ? `https://${org.primary_domain}/brand/logo.png` : null,
    primary: org.brand.primary_colour ?? "#1F2B66",
    accent: org.brand.accent_colour ?? "#B08A2E",
  };
}

export function senderFor(org: Organisation) {
  return { name: `${org.short_name} Electoral Committee`, address: org.email_from || process.env.EMAIL_FROM || "" };
}

export async function getBroadcast(orgId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [b] = await sql<Broadcast[]>`select * from broadcasts where id = ${id} and organisation_id = ${orgId}`;
  return b ?? null;
}

export type Audience = "members" | "voters";
export const AUDIENCE_LABEL: Record<Audience, string> = { members: "Every active member with an email address", voters: "Voters only: members on the frozen voter register" };

/** The members an announcement goes to. "voters" needs a frozen register; it uses each voter's current email. */
function audienceMembers(tx: Tx, orgId: string, audience: Audience) {
  return audience === "voters"
    ? tx`select m.id, m.email, m.membership_no from members m join voter_register_entries v on v.member_id = m.id
         join voter_registers r on r.id = v.register_id and r.state = 'frozen' and r.organisation_id = ${orgId}
         where m.organisation_id = ${orgId} and v.removed_by_exception is null and coalesce(trim(m.email), '') <> ''`
    : tx`select m.id, m.email, m.membership_no from members m where m.organisation_id = ${orgId} and m.status = 'active' and coalesce(trim(m.email), '') <> ''`;
}

/** Distinct email addresses in the audience. */
export async function audienceSize(orgId: string, audience: Audience = "members", tx: Tx = sql) {
  const [r] = await tx<{ addresses: number; members: number }[]>`
    select count(distinct lower(trim(a.email)))::int addresses, count(*)::int members from (${audienceMembers(tx, orgId, audience)}) a`;
  return r;
}

export async function createBroadcast(orgId: string, staffId: string, subject: string, body: string, ip: string | null, audience: Audience = "members") {
  if (!subject.trim() || !body.trim()) throw new BroadcastError("Enter a subject and a message.");
  if (audience !== "members" && audience !== "voters") throw new BroadcastError("Choose who receives it.");
  return sql.begin(async (tx) => {
    const [b] = await tx<{ id: string }[]>`insert into broadcasts (organisation_id, subject, body, created_by, audience)
      values (${orgId}, ${subject.trim()}, ${body}, ${staffId}, ${audience}) returning id`;
    await audit({ organisationId: orgId, actorType: "staff", actorId: staffId, action: "broadcast.created", targetType: "broadcast", targetId: b.id,
      detail: { subject: subject.trim(), audience }, ip }, tx);
    return b;
  });
}

export async function updateBroadcast(orgId: string, staffId: string, id: string, subject: string, body: string, ip: string | null) {
  if (!subject.trim() || !body.trim()) throw new BroadcastError("Enter a subject and a message.");
  await sql.begin(async (tx) => {
    const [b] = await tx`update broadcasts set subject = ${subject.trim()}, body = ${body}, edited_at = now()
      where id = ${id} and organisation_id = ${orgId} and state = 'draft' returning id`;
    if (!b) throw new BroadcastError("This announcement has already been sent and can no longer be edited.");
    await audit({ organisationId: orgId, actorType: "staff", actorId: staffId, action: "broadcast.edited", targetType: "broadcast", targetId: id, ip }, tx);
  });
}

export async function sendTest(org: Organisation, staffId: string, to: string, id: string, ip: string | null) {
  const b = await getBroadcast(org.id, id);
  if (!b) throw new BroadcastError("Announcement not found.");
  const brand = emailBrand(org);
  const from = senderFor(org);
  const r = await sendEmail({
    to, subject: `[Test] ${b.subject}`, text: renderText(b.subject, b.body, brand), html: renderHtml(b.subject, b.body, brand),
    fromName: from.name, fromAddress: from.address, replyTo: org.contacts.email ?? null,
  });
  if (r.status === "failed") throw new BroadcastError(`The test email could not be sent: ${r.error}`);
  await sql.begin(async (tx) => {
    await tx`update broadcasts set test_sent_to = ${to}, test_sent_at = now() where id = ${id}`;
    await audit({ organisationId: org.id, actorType: "staff", actorId: staffId, action: "broadcast.test_sent", targetType: "broadcast", targetId: id,
      detail: { to, provider_ref: r.providerRef ?? null }, ip }, tx);
  });
}

/** Queues one delivery per distinct address. Only the owner may start a send, and only after a test of the final text. */
export async function startBroadcast(orgId: string, staffId: string, id: string, owner: boolean, confirmCount: number, ip: string | null) {
  if (!owner) throw new BroadcastError("Only the owner can send an announcement to members.");
  return sql.begin(async (tx) => {
    const [b] = await tx<Broadcast[]>`select * from broadcasts where id = ${id} and organisation_id = ${orgId} for update`;
    if (!b) throw new BroadcastError("Announcement not found.");
    if (b.state !== "draft") throw new BroadcastError("This announcement has already been sent.");
    if (!b.test_sent_at || b.test_sent_at < b.edited_at) throw new BroadcastError("Send yourself a test of the final text first.");
    if (b.audience === "voters") {
      const [f] = await tx`select 1 from voter_registers where organisation_id = ${orgId} and state = 'frozen'`;
      if (!f) throw new BroadcastError("Voters-only announcements can be sent once the voter register is frozen.");
    }
    const { addresses: n } = await audienceSize(orgId, b.audience, tx);
    if (confirmCount !== n) throw new BroadcastError(`Type the number of recipients (${n.toLocaleString("en-NG")}) to confirm.`);
    await tx`
      insert into broadcast_deliveries (broadcast_id, organisation_id, email, member_id)
      select distinct on (lower(trim(a.email))) ${id}::uuid, ${orgId}::uuid, lower(trim(a.email)), a.id from (${audienceMembers(tx, orgId, b.audience)}) a
      order by lower(trim(a.email)), a.membership_no
      on conflict do nothing`;
    await tx`update broadcasts set state = 'sending', started_by = ${staffId}, started_at = now() where id = ${id}`;
    await audit({ organisationId: orgId, actorType: "staff", actorId: staffId, action: "broadcast.started", targetType: "broadcast", targetId: id,
      detail: { subject: b.subject, recipients: n, audience: b.audience }, ip }, tx);
    return n;
  });
}

export async function progress(id: string): Promise<Progress> {
  const [r] = await sql<{ total: number; sent: number; failed: number }[]>`
    select count(*)::int total, count(*) filter (where status = 'sent')::int sent, count(*) filter (where status = 'failed')::int failed
    from broadcast_deliveries where broadcast_id = ${id}`;
  const remaining = r.total - r.sent - r.failed;
  return { ...r, remaining, done: r.total > 0 && remaining === 0 };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Claims a batch: first any batch left mid-send by a request that died, else up to 100 new deliveries. */
async function claim(id: string): Promise<{ key: string; rows: { id: string; email: string }[] } | null> {
  return sql.begin(async (tx) => {
    const [stale] = await tx<{ batch_key: string }[]>`
      select batch_key from broadcast_deliveries where broadcast_id = ${id} and status = 'sending' and claimed_at < now() - ${STALE}::interval
      limit 1 for update skip locked`;
    if (stale) {
      const rows = await tx<{ id: string; email: string }[]>`
        update broadcast_deliveries set claimed_at = now() where broadcast_id = ${id} and batch_key = ${stale.batch_key} and status = 'sending'
        returning id::text, email`;
      return { key: stale.batch_key, rows };
    }
    const next = await tx<{ id: string; email: string }[]>`
      select id::text, email from broadcast_deliveries where broadcast_id = ${id} and status = 'pending' order by id limit ${BATCH} for update skip locked`;
    if (!next.length) return null;
    const key = `broadcast-${id}-${next[0].id}`;
    await tx`update broadcast_deliveries set status = 'sending', batch_key = ${key}, claimed_at = now() where id = any(${next.map((r) => r.id)}::bigint[])`;
    return { key, rows: next };
  });
}

/**
 * Sends batches until the time budget is spent. Safe to call repeatedly and from several tabs:
 * claims use row locks and every batch carries an idempotency key.
 */
export async function processBroadcast(org: Organisation, staffId: string, id: string, budgetMs: number, ip: string | null): Promise<Progress> {
  const b = await getBroadcast(org.id, id);
  if (!b) throw new BroadcastError("Announcement not found.");
  if (b.state !== "draft") {
    const brand = emailBrand(org);
    const from = senderFor(org);
    const html = renderHtml(b.subject, b.body, brand);
    const text = renderText(b.subject, b.body, brand);
    const deadline = Date.now() + budgetMs;
    while (b.state === "sending" && Date.now() < deadline) {
      const batch = await claim(id);
      if (!batch) break;
      let result = await sendEmailBatch(batch.rows.map((r) => ({
        to: r.email, subject: b.subject, text, html, from: `${from.name} <${from.address}>`, replyTo: org.contacts.email ?? null,
      })), batch.key);
      for (let attempt = 1; result.status === "failed" && result.retryable && attempt < 4 && Date.now() < deadline; attempt++) {
        await sleep(result.retryAfterMs ?? 1000 * attempt);
        result = await sendEmailBatch(batch.rows.map((r) => ({
          to: r.email, subject: b.subject, text, html, from: `${from.name} <${from.address}>`, replyTo: org.contacts.email ?? null,
        })), batch.key);
      }
      if (result.status === "failed") {
        if (result.retryable) break; // left as 'sending'; picked up again with the same idempotency key
        await sql`update broadcast_deliveries set status = 'failed', error = ${result.error.slice(0, 500)} where batch_key = ${batch.key} and status = 'sending'`;
      } else {
        const ids = batch.rows.map((r) => r.id);
        const refs = result.ids.map((x) => x ?? "");
        await sql`
          update broadcast_deliveries d set status = 'sent', sent_at = now(), provider_ref = nullif(v.ref, '')
          from unnest(${ids}::bigint[], ${refs}::text[]) as v(id, ref) where d.id = v.id`;
      }
      await sleep(GAP_MS);
    }
  }
  const p = await progress(id);
  if (p.done) {
    const [fin] = await sql<{ id: string }[]>`update broadcasts set state = 'sent', finished_at = now() where id = ${id} and state = 'sending' returning id`;
    if (fin) {
      await audit({ organisationId: org.id, actorType: "staff", actorId: staffId, action: "broadcast.finished", targetType: "broadcast", targetId: id,
        detail: { total: p.total, sent: p.sent, failed: p.failed }, ip });
    }
  }
  return p;
}

export async function failedDeliveries(id: string) {
  return sql<{ email: string; error: string | null }[]>`select email, error from broadcast_deliveries where broadcast_id = ${id} and status = 'failed' order by email limit 200`;
}
