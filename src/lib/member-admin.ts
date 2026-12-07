// Committee tools for a single member record: contact fixes, financial-status
// changes (maker-checker) and a support view of recent sign-in codes.
import { sql } from "./db";
import { audit } from "./audit";
import { cleanPhone, normaliseEmail } from "./members-import";
import { financialCutoff } from "./elections";

async function assertBeforeCutoff(orgId: string, now = new Date()) {
  const c = await financialCutoff(orgId);
  if (c && now > c) throw new MemberAdminError("cutoff", "The financial-status cut-off has passed. After the register is frozen, use a register exception on the Voter register page.");
}

export class MemberAdminError extends Error {
  constructor(public code: string, message: string) { super(message); }
}

export type MemberRecord = {
  id: string; membership_no: string; title: string | null; first_name: string; last_name: string; email: string | null;
  phone: string | null; grade: string | null; branch: string | null; is_financial: boolean; financial_as_of: Date | null;
  status: string; created_at: Date; updated_at: Date;
};

export type StatusChange = {
  id: string; field: string; old_value: string | null; new_value: string | null; reason: string; state: string;
  requested_by: string | null; requester: string | null; approver: string | null; created_at: Date; decided_at: Date | null;
};

export type CodeEvent = {
  created_at: Date; purpose: string; channel: string; destination_hint: string; delivery_status: string;
  attempts: number; consumed_at: Date | null; expired: boolean;
};

export async function memberRecord(orgId: string, id: string): Promise<MemberRecord | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [m] = await sql<MemberRecord[]>`
    select id, membership_no, title, first_name, last_name, email, phone, grade, branch, is_financial, financial_as_of, status, created_at, updated_at
    from members where id = ${id} and organisation_id = ${orgId}`;
  return m ?? null;
}

export async function memberChanges(orgId: string, memberId: string) {
  return sql<StatusChange[]>`
    select c.id, c.field, c.old_value, c.new_value, c.reason, c.state, c.requested_by, a.full_name as requester, b.full_name as approver,
           c.created_at, c.decided_at
    from member_status_changes c
    left join staff_users a on a.id = c.requested_by left join staff_users b on b.id = c.approved_by
    where c.organisation_id = ${orgId} and c.member_id = ${memberId}
    order by c.created_at desc limit 50`;
}

export async function memberCodes(orgId: string, memberId: string) {
  return sql<CodeEvent[]>`
    select created_at, purpose, channel, destination_hint, delivery_status, attempts, consumed_at, expires_at < now() as expired
    from otp_challenges where organisation_id = ${orgId} and subject_type = 'member' and subject_id = ${memberId}
    order by created_at desc limit 15`;
}

export async function memberLastSignIn(orgId: string, memberId: string): Promise<Date | null> {
  const [s] = await sql<{ created_at: Date }[]>`
    select created_at from sessions where organisation_id = ${orgId} and subject_type = 'member' and subject_id = ${memberId}
    order by created_at desc limit 1`;
  return s?.created_at ?? null;
}

/** Corrects email and telephone. Takes effect immediately; every change is recorded with its reason. */
export async function updateContact(
  orgId: string, staffId: string, memberId: string, input: { email: string; phone: string; reason: string }, ip: string | null,
) {
  const reason = input.reason.trim();
  if (!reason) throw new MemberAdminError("reason", "Give a reason for the change, for example how the member contacted the Committee.");
  const email = input.email.trim() ? normaliseEmail(input.email) : null;
  if (input.email.trim() && !email) throw new MemberAdminError("email", "That email address does not look right.");
  const phone = cleanPhone(input.phone);
  await sql.begin(async (tx) => {
    const [m] = await tx<{ email: string | null; phone: string | null }[]>`
      select email, phone from members where id = ${memberId} and organisation_id = ${orgId} for update`;
    if (!m) throw new MemberAdminError("missing", "Member not found.");
    const changes: Array<[string, string | null, string | null]> = [];
    if (m.email !== email) changes.push(["email", m.email, email]);
    if (m.phone !== phone) changes.push(["phone", m.phone, phone]);
    if (!changes.length) throw new MemberAdminError("nochange", "Nothing was changed.");
    await tx`update members set email = ${email}, phone = ${phone}, updated_at = now() where id = ${memberId}`;
    for (const [field, oldV, newV] of changes) {
      await tx`insert into member_status_changes (organisation_id, member_id, field, old_value, new_value, reason, state, requested_by, decided_at)
               values (${orgId}, ${memberId}, ${field}, ${oldV}, ${newV}, ${reason}, 'approved', ${staffId}, now())`;
    }
    await audit({ organisationId: orgId, actorType: "staff", actorId: staffId, action: "member.contact_updated", targetType: "member",
      targetId: memberId, reason, detail: { fields: changes.map((c) => c[0]) }, ip }, tx);
  });
}

/** Proposes a financial-status change. A different staff member must approve it,
 *  except for the organisation owner, whose change applies at once and is recorded as an owner override. */
export async function requestFinancialChange(
  orgId: string, staffId: string, memberId: string, makeFinancial: boolean, reason: string, ip: string | null, owner = false,
): Promise<"pending" | "applied"> {
  if (!reason.trim()) throw new MemberAdminError("reason", "Give a reason, for example the receipt or list the change is based on.");
  await assertBeforeCutoff(orgId);
  return sql.begin(async (tx) => {
    const [m] = await tx<{ is_financial: boolean }[]>`select is_financial from members where id = ${memberId} and organisation_id = ${orgId} for update`;
    if (!m) throw new MemberAdminError("missing", "Member not found.");
    if (m.is_financial === makeFinancial) throw new MemberAdminError("nochange", "The member already has that status.");
    const [open] = await tx`select 1 from member_status_changes where member_id = ${memberId} and field = 'is_financial' and state = 'pending'`;
    if (open) throw new MemberAdminError("pending", "A financial-status change for this member is already awaiting approval.");
    if (owner) {
      const [c] = await tx<{ id: string }[]>`
        insert into member_status_changes (organisation_id, member_id, field, old_value, new_value, reason, state, requested_by, approved_by, decided_at, owner_override)
        values (${orgId}, ${memberId}, 'is_financial', ${String(m.is_financial)}, ${String(makeFinancial)}, ${reason.trim()}, 'approved', ${staffId}, ${staffId}, now(), true)
        returning id`;
      await tx`update members set is_financial = ${makeFinancial}, financial_as_of = (now() at time zone 'Africa/Lagos')::date, updated_at = now()
               where id = ${memberId}`;
      await audit({ organisationId: orgId, actorType: "staff", actorId: staffId, action: "member.financial_change_approved", targetType: "member",
        targetId: memberId, reason: reason.trim(), detail: { change_id: c.id, to: makeFinancial, owner_override: true }, ip }, tx);
      return "applied" as const;
    }
    const [c] = await tx<{ id: string }[]>`
      insert into member_status_changes (organisation_id, member_id, field, old_value, new_value, reason, state, requested_by)
      values (${orgId}, ${memberId}, 'is_financial', ${String(m.is_financial)}, ${String(makeFinancial)}, ${reason.trim()}, 'pending', ${staffId})
      returning id`;
    await audit({ organisationId: orgId, actorType: "staff", actorId: staffId, action: "member.financial_change_requested", targetType: "member",
      targetId: memberId, reason: reason.trim(), detail: { change_id: c.id, to: makeFinancial }, ip }, tx);
    return "pending" as const;
  });
}

export async function decideFinancialChange(orgId: string, staffId: string, changeId: string, approve: boolean, ip: string | null, owner = false) {
  if (approve) await assertBeforeCutoff(orgId);
  await sql.begin(async (tx) => {
    const [c] = await tx<{ id: string; member_id: string; requested_by: string | null; new_value: string; state: string }[]>`
      select id, member_id, requested_by, new_value, state from member_status_changes
      where id = ${changeId} and organisation_id = ${orgId} and field = 'is_financial' for update`;
    if (!c || c.state !== "pending") throw new MemberAdminError("state", "This change is no longer awaiting approval.");
    const self = c.requested_by === staffId;
    if (self && !owner) throw new MemberAdminError("self", "You requested this change, so another Committee member must approve it.");
    await tx`update member_status_changes set state = ${approve ? "approved" : "rejected"}, approved_by = ${staffId}, decided_at = now(), owner_override = ${self}
             where id = ${c.id}`;
    if (approve) {
      await tx`update members set is_financial = ${c.new_value === "true"}, financial_as_of = (now() at time zone 'Africa/Lagos')::date, updated_at = now()
               where id = ${c.member_id}`;
    }
    await audit({ organisationId: orgId, actorType: "staff", actorId: staffId,
      action: approve ? "member.financial_change_approved" : "member.financial_change_rejected",
      targetType: "member", targetId: c.member_id, detail: { change_id: c.id, ...(self ? { owner_override: true } : {}) }, ip }, tx);
  });
}

export async function pendingFinancialChanges(orgId: string) {
  return sql<{ id: string; member_id: string; membership_no: string; name: string; new_value: string; reason: string; requester: string | null; requested_by: string | null; created_at: Date }[]>`
    select c.id, c.member_id, m.membership_no, concat_ws(' ', m.last_name, m.first_name) as name, c.new_value, c.reason,
           s.full_name as requester, c.requested_by, c.created_at
    from member_status_changes c join members m on m.id = c.member_id left join staff_users s on s.id = c.requested_by
    where c.organisation_id = ${orgId} and c.field = 'is_financial' and c.state = 'pending' order by c.created_at`;
}
