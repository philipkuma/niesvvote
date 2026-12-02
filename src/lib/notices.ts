import { sql, type Tx } from "./db";
import { audit } from "./audit";

export type Notice = {
  id: string; election_id: string | null; kind: "notice" | "guideline" | "faq" | "page"; title: string; body: string;
  state: "draft" | "pending_approval" | "published" | "withdrawn" | "superseded"; publish_at: Date | null; version: number;
  supersedes_id: string | null; pinned: boolean; sort_order: number; authored_by: string | null; approved_by: string | null;
  approved_at: Date | null; withdrawn_reason: string | null; created_at: Date; updated_at: Date;
};

/** Publicly visible: published and publish time reached. */
export async function publicNotices(orgId: string, kinds: Notice["kind"][] = ["notice", "guideline"], tx: Tx = sql) {
  return tx<Notice[]>`
    select * from notices where organisation_id = ${orgId} and state = 'published'
      and (publish_at is null or publish_at <= now()) and kind = any(${kinds})
    order by pinned desc, coalesce(publish_at, created_at) desc, sort_order`;
}

export async function publicNotice(orgId: string, id: string, tx: Tx = sql) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [n] = await tx<Notice[]>`
    select * from notices where organisation_id = ${orgId} and id = ${id}
      and state in ('published','superseded','withdrawn') and (publish_at is null or publish_at <= now())`;
  return n ?? null;
}

export class NoticeError extends Error {}

export async function createNotice(orgId: string, electionId: string | null, staffId: string, input: { kind: Notice["kind"]; title: string; body: string; publishAt: string | null; pinned: boolean; supersedesId?: string | null }, ip: string | null) {
  if (!input.title.trim() || !input.body.trim()) throw new NoticeError("Enter a title and body.");
  return sql.begin(async (tx) => {
    const [n] = await tx<{ id: string }[]>`
      insert into notices (organisation_id, election_id, kind, title, body, publish_at, pinned, authored_by, supersedes_id, version)
      values (${orgId}, ${electionId}, ${input.kind}, ${input.title.trim()}, ${input.body}, ${input.publishAt}, ${input.pinned}, ${staffId}, ${input.supersedesId ?? null},
              coalesce((select version + 1 from notices where id = ${input.supersedesId ?? null} and organisation_id = ${orgId}), 1))
      returning id`;
    await audit({ organisationId: orgId, electionId, actorType: "staff", actorId: staffId, action: "notice.created", targetType: "notice", targetId: n.id,
      detail: { kind: input.kind, title: input.title.trim(), supersedes_id: input.supersedesId ?? null }, ip }, tx);
    return n;
  });
}

export async function updateDraft(orgId: string, staffId: string, id: string, input: { title: string; body: string; publishAt: string | null; pinned: boolean }, ip: string | null) {
  await sql.begin(async (tx) => {
    const [n] = await tx`update notices set title = ${input.title.trim()}, body = ${input.body}, publish_at = ${input.publishAt}, pinned = ${input.pinned},
      authored_by = ${staffId}, updated_at = now()
      where id = ${id} and organisation_id = ${orgId} and state = 'draft' returning id`;
    if (!n) throw new NoticeError("Only drafts can be edited. To change published content, create a new version.");
    await audit({ organisationId: orgId, actorType: "staff", actorId: staffId, action: "notice.edited", targetType: "notice", targetId: id, ip }, tx);
  });
}

export async function submitForApproval(orgId: string, staffId: string, id: string, ip: string | null) {
  await sql.begin(async (tx) => {
    // The submitter becomes the author of record if none exists (e.g. imported drafts), so they cannot also approve it.
    const [n] = await tx`update notices set state = 'pending_approval', authored_by = coalesce(authored_by, ${staffId}), updated_at = now()
      where id = ${id} and organisation_id = ${orgId} and state = 'draft' returning id`;
    if (!n) throw new NoticeError("Only drafts can be submitted for approval.");
    await audit({ organisationId: orgId, actorType: "staff", actorId: staffId, action: "notice.submitted", targetType: "notice", targetId: id, ip }, tx);
  });
}

/** Maker-checker: the approver must differ from the last author. Publishing a new version supersedes the old one. */
export async function approveAndPublish(orgId: string, staffId: string, id: string, ip: string | null, owner = false) {
  await sql.begin(async (tx) => {
    const [n] = await tx<Notice[]>`select * from notices where id = ${id} and organisation_id = ${orgId} for update`;
    if (!n || n.state !== "pending_approval") throw new NoticeError("This notice is not awaiting approval.");
    if (n.authored_by === staffId && !owner) throw new NoticeError("You cannot approve content you wrote or last edited. Another approver must do this.");
    await tx`update notices set state = 'published', approved_by = ${staffId}, approved_at = now(), owner_override = ${n.authored_by === staffId}, publish_at = coalesce(publish_at, now()), updated_at = now()
             where id = ${id}`;
    if (n.supersedes_id) {
      await tx`update notices set state = 'superseded', updated_at = now() where id = ${n.supersedes_id} and organisation_id = ${orgId} and state = 'published'`;
    }
    await audit({ organisationId: orgId, electionId: n.election_id, actorType: "staff", actorId: staffId, action: "notice.published", targetType: "notice", targetId: id,
      detail: { supersedes_id: n.supersedes_id, title: n.title, ...(owner && n.authored_by === staffId ? { owner_override: true } : {}) }, ip }, tx);
  });
}

export async function returnToDraft(orgId: string, staffId: string, id: string, reason: string, ip: string | null) {
  await sql.begin(async (tx) => {
    const [n] = await tx`update notices set state = 'draft', updated_at = now() where id = ${id} and organisation_id = ${orgId} and state = 'pending_approval' returning id`;
    if (!n) throw new NoticeError("This notice is not awaiting approval.");
    await audit({ organisationId: orgId, actorType: "staff", actorId: staffId, action: "notice.returned", targetType: "notice", targetId: id, reason, ip }, tx);
  });
}

export async function withdraw(orgId: string, staffId: string, id: string, reason: string, ip: string | null) {
  if (!reason.trim()) throw new NoticeError("Give a reason for withdrawing this notice.");
  await sql.begin(async (tx) => {
    const [n] = await tx`update notices set state = 'withdrawn', withdrawn_reason = ${reason.trim()}, updated_at = now()
      where id = ${id} and organisation_id = ${orgId} and state = 'published' returning id`;
    if (!n) throw new NoticeError("Only published notices can be withdrawn.");
    await audit({ organisationId: orgId, actorType: "staff", actorId: staffId, action: "notice.withdrawn", targetType: "notice", targetId: id, reason, ip }, tx);
  });
}

/** Help content (FAQs and pages) is operational guidance, not an official notice: editors publish it directly.
 *  The organisation owner may publish any kind directly; that is recorded as an owner override. */
export const DIRECT_PUBLISH_KINDS: Notice["kind"][] = ["faq", "page"];

export async function publishDirect(orgId: string, staffId: string, id: string, ip: string | null, owner = false) {
  await sql.begin(async (tx) => {
    const [n] = await tx<Notice[]>`select * from notices where id = ${id} and organisation_id = ${orgId} for update`;
    if (!n || n.state !== "draft") throw new NoticeError("Only drafts can be published.");
    const override = !DIRECT_PUBLISH_KINDS.includes(n.kind);
    if (override && !owner) throw new NoticeError("Notices and guidelines need a second person to approve them.");
    await tx`update notices set state = 'published', authored_by = coalesce(authored_by, ${staffId}),
             approved_by = ${override ? staffId : null}, approved_at = ${override ? new Date() : null}, owner_override = ${override}, publish_at = coalesce(publish_at, now()), updated_at = now()
             where id = ${id}`;
    if (n.supersedes_id) {
      await tx`update notices set state = 'superseded', updated_at = now() where id = ${n.supersedes_id} and organisation_id = ${orgId} and state = 'published'`;
    }
    await audit({ organisationId: orgId, electionId: n.election_id, actorType: "staff", actorId: staffId, action: "notice.published_direct",
      targetType: "notice", targetId: id, detail: { kind: n.kind, title: n.title, supersedes_id: n.supersedes_id, ...(override ? { owner_override: true } : {}) }, ip }, tx);
  });
}
