// R3: the voter register. Before the freeze the register is the live list of active, financial members.
// After the financial-status cut-off, a register officer proposes a freeze; a second person approves it.
// Once frozen, the only way on or off the register is an exception that a second person approves.
import { sql, type Tx } from "./db";
import { audit } from "./audit";
import { sha256Hex } from "./crypto";
import type { Election } from "./elections";
import type { Organisation } from "./tenant";
import { stableJson } from "./submission";

export class RegisterError extends Error {}

export type Register = {
  id: string; election_id: string; state: "proposed" | "frozen" | "rejected"; totals: Totals; entries_sha256: string;
  proposed_by: string; proposed_at: Date; decided_by: string | null; decided_at: Date | null; decision_note: string | null; owner_override: boolean;
};
export type Totals = {
  members_active: number; financial: number; not_financial: number; inactive: number; voters: number;
  voters_without_email: number; voters_without_contact: number; shared_email_groups: number; shared_phone_groups: number;
};
export type SharedGroup = { kind: "email" | "phone"; value: string; hash: string; members: { id: string; membership_no: string; name: string; financial: boolean }[]; reviewed: { note: string; by: string; at: Date } | null };

const NAME = sql`concat_ws(' ', m.title, nullif(m.first_name, '-'), m.last_name)`;

export function cutoffPassed(e: Election, now = new Date()) {
  return !!e.financial_cutoff_at && now > e.financial_cutoff_at;
}

/** Members who share an email or phone. Shared contacts break sign-in by code and trip the one-device rule. */
export async function sharedGroups(orgId: string, electionId: string): Promise<SharedGroup[]> {
  const rows = await sql<{ kind: "email" | "phone"; value: string; id: string; membership_no: string; name: string; financial: boolean }[]>`
    with c as (
      select 'email' as kind, lower(trim(email)) as value, id from members where organisation_id = ${orgId} and status = 'active' and coalesce(trim(email), '') <> ''
      union all
      select 'phone', trim(phone), id from members where organisation_id = ${orgId} and status = 'active' and coalesce(trim(phone), '') <> ''
    ), g as (select kind, value from c group by kind, value having count(*) > 1)
    select g.kind, g.value, m.id, m.membership_no, ${NAME} as name, m.is_financial as financial
    from g join c on c.kind = g.kind and c.value = g.value join members m on m.id = c.id
    order by g.kind, g.value, m.membership_no`;
  const reviews = await sql<{ kind: string; value_hash: string; member_ids: string[]; note: string; full_name: string; reviewed_at: Date }[]>`
    select r.kind, r.value_hash, r.member_ids, r.note, s.full_name, r.reviewed_at from shared_contact_reviews r join staff_users s on s.id = r.reviewed_by
    where r.election_id = ${electionId}`;
  const groups = new Map<string, SharedGroup>();
  for (const r of rows) {
    const key = `${r.kind}:${r.value}`;
    if (!groups.has(key)) groups.set(key, { kind: r.kind, value: r.value, hash: sha256Hex(`${r.kind}:${r.value}`), members: [], reviewed: null });
    groups.get(key)!.members.push({ id: r.id, membership_no: r.membership_no, name: r.name, financial: r.financial });
  }
  for (const g of groups.values()) {
    const ids = g.members.map((m) => m.id).sort().join(",");
    const rv = reviews.find((x) => x.kind === g.kind && x.value_hash === g.hash && [...x.member_ids].sort().join(",") === ids);
    if (rv) g.reviewed = { note: rv.note, by: rv.full_name, at: rv.reviewed_at };
  }
  return [...groups.values()];
}

export async function reviewSharedGroup(org: Organisation, e: Election, staffId: string, kind: string, hash: string, note: string, ip: string | null) {
  if (!note.trim()) throw new RegisterError("Record what was decided, for example that the members are aware, or that a contact was corrected.");
  const g = (await sharedGroups(org.id, e.id)).find((x) => x.kind === kind && x.hash === hash);
  if (!g) throw new RegisterError("That shared contact no longer exists. It may have been corrected.");
  const ids = g.members.map((m) => m.id);
  await sql.begin(async (tx) => {
    await tx`insert into shared_contact_reviews (organisation_id, election_id, kind, value_hash, member_ids, note, reviewed_by)
      values (${org.id}, ${e.id}, ${kind}, ${hash}, ${ids}, ${note.trim().slice(0, 1000)}, ${staffId})
      on conflict (election_id, kind, value_hash) do update set member_ids = excluded.member_ids, note = excluded.note, reviewed_by = excluded.reviewed_by, reviewed_at = now()`;
    await audit({ organisationId: org.id, electionId: e.id, actorType: "staff", actorId: staffId, action: "register.shared_contact_reviewed",
      detail: { kind, value_hash: hash, members: g.members.map((m) => m.membership_no) }, reason: note.trim().slice(0, 1000), ip }, tx);
  });
}

type Entry = { member_id: string; membership_no: string; full_name: string; grade: string | null; branch: string | null; email: string | null };

/** The live list of voters: active, financial members. */
async function liveEntries(orgId: string, tx: Tx = sql) {
  return tx<Entry[]>`select m.id as member_id, m.membership_no, ${NAME} as full_name, m.grade, m.branch, nullif(lower(trim(m.email)), '') as email
    from members m where m.organisation_id = ${orgId} and m.status = 'active' and m.is_financial order by m.membership_no`;
}

function entriesHash(entries: Entry[]) {
  return sha256Hex(stableJson(entries.map((x) => [x.membership_no, x.full_name, x.grade, x.branch, x.email])));
}

export async function totals(orgId: string, electionId: string, tx: Tx = sql): Promise<Totals> {
  const [t] = await tx<Omit<Totals, "shared_email_groups" | "shared_phone_groups">[]>`
    select count(*) filter (where status = 'active')::int as members_active,
      count(*) filter (where status = 'active' and is_financial)::int as financial,
      count(*) filter (where status = 'active' and not is_financial)::int as not_financial,
      count(*) filter (where status <> 'active')::int as inactive,
      count(*) filter (where status = 'active' and is_financial)::int as voters,
      count(*) filter (where status = 'active' and is_financial and coalesce(trim(email), '') = '')::int as voters_without_email,
      count(*) filter (where status = 'active' and is_financial and coalesce(trim(email), '') = '' and coalesce(trim(phone), '') = '')::int as voters_without_contact
    from members where organisation_id = ${orgId}`;
  const g = await sharedGroups(orgId, electionId);
  return { ...t, shared_email_groups: g.filter((x) => x.kind === "email").length, shared_phone_groups: g.filter((x) => x.kind === "phone").length };
}

export async function liveRegister(electionId: string, tx: Tx = sql) {
  const [r] = await tx<Register[]>`select * from voter_registers where election_id = ${electionId} and state in ('proposed','frozen')`;
  return r ?? null;
}

export async function registerHistory(electionId: string) {
  return sql<(Register & { proposer: string; decider: string | null })[]>`
    select r.*, a.full_name as proposer, b.full_name as decider from voter_registers r join staff_users a on a.id = r.proposed_by
    left join staff_users b on b.id = r.decided_by where r.election_id = ${electionId} order by r.proposed_at desc`;
}

/** Everything that must be true before the register can be frozen. */
export async function freezeBlocks(org: Organisation, e: Election, now = new Date()) {
  const out: string[] = [];
  if (!e.financial_cutoff_at) out.push("Set the financial-status cut-off date first.");
  else if (!cutoffPassed(e, now)) out.push("The financial-status cut-off has not passed yet.");
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int n from member_status_changes where organisation_id = ${org.id} and state = 'pending'`;
  if (n) out.push(`${n} financial-status change${n === 1 ? " is" : "s are"} still awaiting approval. Approve or reject ${n === 1 ? "it" : "them"} first.`);
  const open = (await sharedGroups(org.id, e.id)).filter((g) => !g.reviewed);
  if (open.length) out.push(`${open.length} shared email or phone number${open.length === 1 ? " has" : "s have"} not been reviewed.`);
  return out;
}

export async function proposeFreeze(org: Organisation, e: Election, staffId: string, ip: string | null, now = new Date()) {
  const blocks = await freezeBlocks(org, e, now);
  if (blocks.length) throw new RegisterError(blocks.join(" "));
  return sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${`register:${e.id}`}))`;
    if (await liveRegister(e.id, tx)) throw new RegisterError("A register is already proposed or frozen.");
    const entries = await liveEntries(org.id, tx);
    const t = await totals(org.id, e.id, tx);
    const hash = entriesHash(entries);
    const [r] = await tx<{ id: string }[]>`insert into voter_registers (organisation_id, election_id, totals, entries_sha256, proposed_by)
      values (${org.id}, ${e.id}, ${tx.json(t as never)}, ${hash}, ${staffId}) returning id`;
    for (let i = 0; i < entries.length; i += 1000) {
      const rows = entries.slice(i, i + 1000).map((x) => ({ register_id: r.id, ...x }));
      await tx`insert into voter_register_entries ${tx(rows, "register_id", "member_id", "membership_no", "full_name", "grade", "branch", "email")}`;
    }
    await audit({ organisationId: org.id, electionId: e.id, actorType: "staff", actorId: staffId, action: "register.freeze_proposed", targetType: "voter_register", targetId: r.id,
      detail: { voters: entries.length, entries_sha256: hash, totals: t }, ip }, tx);
    return { id: r.id, voters: entries.length, hash };
  });
}

/** A second person approves the freeze; the owner may approve their own. Refused if the register changed after it was proposed. */
export async function decideFreeze(org: Organisation, e: Election, staffId: string, registerId: string, approve: boolean, note: string, owner: boolean, ip: string | null) {
  if (!approve && !note.trim()) throw new RegisterError("Say why you are rejecting the proposed register.");
  await sql.begin(async (tx) => {
    const [r] = await tx<Register[]>`select * from voter_registers where id = ${registerId} and election_id = ${e.id} for update`;
    if (!r || r.state !== "proposed") throw new RegisterError("There is no proposed register waiting for a decision.");
    const self = r.proposed_by === staffId;
    if (self && !owner) throw new RegisterError("Another Committee member must approve the freeze you proposed.");
    if (approve) {
      const now = entriesHash(await liveEntries(org.id, tx));
      if (now !== r.entries_sha256) throw new RegisterError("Members' records have changed since the register was proposed. Reject this proposal and propose the register again.");
    }
    await tx`update voter_registers set state = ${approve ? "frozen" : "rejected"}, decided_by = ${staffId}, decided_at = now(), decision_note = ${note.trim() || null},
      owner_override = ${self} where id = ${r.id}`;
    await audit({ organisationId: org.id, electionId: e.id, actorType: "staff", actorId: staffId, action: approve ? "register.frozen" : "register.freeze_rejected",
      targetType: "voter_register", targetId: r.id, reason: note.trim() || null,
      detail: { voters: r.totals.voters, entries_sha256: r.entries_sha256, ...(self ? { owner_override: true } : {}) }, ip }, tx);
  });
}

export async function frozenRegister(electionId: string, tx: Tx = sql) {
  const [r] = await tx<Register[]>`select * from voter_registers where election_id = ${electionId} and state = 'frozen'`;
  return r ?? null;
}

export async function voterCount(registerId: string) {
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int n from voter_register_entries where register_id = ${registerId} and removed_by_exception is null`;
  return n;
}

/** Whether a member is on the register: the frozen register if there is one, otherwise the live list. */
export async function registerStatus(electionId: string, memberId: string): Promise<{ frozen: boolean; onRegister: boolean }> {
  const f = await frozenRegister(electionId);
  if (f) {
    const [x] = await sql`select 1 from voter_register_entries where register_id = ${f.id} and member_id = ${memberId} and removed_by_exception is null`;
    return { frozen: true, onRegister: !!x };
  }
  const [m] = await sql<{ ok: boolean }[]>`select (status = 'active' and is_financial) as ok from members where id = ${memberId}`;
  return { frozen: false, onRegister: !!m?.ok };
}

// ── Post-freeze exceptions ────────────────────────────────────────────────────

export async function requestException(org: Organisation, e: Election, staffId: string, membershipNo: string, action: string, reason: string, ip: string | null) {
  if (action !== "add" && action !== "remove") throw new RegisterError("Choose add or remove.");
  if (!reason.trim()) throw new RegisterError("Give the reason, with the evidence it is based on.");
  const f = await frozenRegister(e.id);
  if (!f) throw new RegisterError("Exceptions apply only after the register is frozen. Before then, change the member's record.");
  const [m] = await sql<{ id: string }[]>`select id from members where organisation_id = ${org.id} and upper(replace(membership_no, ' ', '')) = ${membershipNo.toUpperCase().replace(/\s+/g, "")}`;
  if (!m) throw new RegisterError(`${membershipNo.trim()} is not on the membership record.`);
  return sql.begin(async (tx) => {
    const [entry] = await tx<{ removed_by_exception: string | null }[]>`select removed_by_exception from voter_register_entries where register_id = ${f.id} and member_id = ${m.id}`;
    const on = !!entry && !entry.removed_by_exception;
    if (action === "add" && on) throw new RegisterError("That member is already on the register.");
    if (action === "remove" && !on) throw new RegisterError("That member is not on the register.");
    const [open] = await tx`select 1 from register_exceptions where register_id = ${f.id} and member_id = ${m.id} and state = 'pending'`;
    if (open) throw new RegisterError("An exception for that member is already awaiting approval.");
    const [x] = await tx<{ id: string }[]>`insert into register_exceptions (organisation_id, register_id, member_id, action, reason, requested_by)
      values (${org.id}, ${f.id}, ${m.id}, ${action}, ${reason.trim().slice(0, 1000)}, ${staffId}) returning id`;
    await audit({ organisationId: org.id, electionId: e.id, actorType: "staff", actorId: staffId, action: "register.exception_requested", targetType: "member", targetId: m.id,
      reason: reason.trim().slice(0, 1000), detail: { exception_id: x.id, action }, ip }, tx);
    return x;
  });
}

export async function decideException(org: Organisation, e: Election, staffId: string, exceptionId: string, approve: boolean, note: string, owner: boolean, ip: string | null) {
  if (!approve && !note.trim()) throw new RegisterError("Say why you are rejecting the exception.");
  await sql.begin(async (tx) => {
    const [x] = await tx<{ id: string; register_id: string; member_id: string; action: string; requested_by: string; state: string }[]>`
      select * from register_exceptions where id = ${exceptionId} and organisation_id = ${org.id} for update`;
    if (!x || x.state !== "pending") throw new RegisterError("This exception is not awaiting a decision.");
    const self = x.requested_by === staffId;
    if (self && !owner) throw new RegisterError("Another Committee member must approve the exception you requested.");
    await tx`update register_exceptions set state = ${approve ? "approved" : "rejected"}, decided_by = ${staffId}, decided_at = now(),
      decision_note = ${note.trim() || null}, owner_override = ${self} where id = ${x.id}`;
    if (approve && x.action === "remove") {
      await tx`update voter_register_entries set removed_by_exception = ${x.id} where register_id = ${x.register_id} and member_id = ${x.member_id}`;
    }
    if (approve && x.action === "add") {
      const [m] = await tx<Entry[]>`select m.id as member_id, m.membership_no, ${NAME} as full_name, m.grade, m.branch, nullif(lower(trim(m.email)), '') as email
        from members m where m.id = ${x.member_id}`;
      await tx`insert into voter_register_entries (register_id, member_id, membership_no, full_name, grade, branch, email, added_by_exception)
        values (${x.register_id}, ${m.member_id}, ${m.membership_no}, ${m.full_name}, ${m.grade}, ${m.branch}, ${m.email}, ${x.id})
        on conflict (register_id, member_id) do update set removed_by_exception = null, added_by_exception = excluded.added_by_exception`;
    }
    await audit({ organisationId: org.id, electionId: e.id, actorType: "staff", actorId: staffId,
      action: approve ? "register.exception_approved" : "register.exception_rejected", targetType: "member", targetId: x.member_id,
      reason: note.trim() || null, detail: { exception_id: x.id, action: x.action, ...(self ? { owner_override: true } : {}) }, ip }, tx);
  });
}

export async function exceptions(registerId: string) {
  return sql<{ id: string; action: string; reason: string; state: string; requested_at: Date; decided_at: Date | null; decision_note: string | null;
    owner_override: boolean; requested_by: string; membership_no: string; name: string; requester: string; decider: string | null }[]>`
    select x.*, m.membership_no, ${NAME} as name, a.full_name as requester, b.full_name as decider
    from register_exceptions x join members m on m.id = x.member_id join staff_users a on a.id = x.requested_by left join staff_users b on b.id = x.decided_by
    where x.register_id = ${registerId} order by x.requested_at desc`;
}

// ── Publication ───────────────────────────────────────────────────────────────

/** The register as members see it: name, membership number and branch only. */
export async function publishedRegister(orgId: string, electionId: string, q: string, page: number, perPage = 100) {
  const f = await frozenRegister(electionId);
  const like = `%${q.trim().toLowerCase()}%`;
  const off = Math.max(0, page - 1) * perPage;
  if (f) {
    const rows = await sql<{ membership_no: string; full_name: string; branch: string | null }[]>`
      select membership_no, full_name, branch from voter_register_entries where register_id = ${f.id} and removed_by_exception is null
        and (${q.trim() === ""} or lower(full_name) like ${like} or lower(membership_no) like ${like})
      order by membership_no limit ${perPage} offset ${off}`;
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int n from voter_register_entries where register_id = ${f.id} and removed_by_exception is null
        and (${q.trim() === ""} or lower(full_name) like ${like} or lower(membership_no) like ${like})`;
    return { frozen: true, frozenAt: f.decided_at, rows, total: n };
  }
  const rows = await sql<{ membership_no: string; full_name: string; branch: string | null }[]>`
    select m.membership_no, ${NAME} as full_name, m.branch from members m where m.organisation_id = ${orgId} and m.status = 'active' and m.is_financial
      and (${q.trim() === ""} or lower(${NAME}) like ${like} or lower(m.membership_no) like ${like})
    order by m.membership_no limit ${perPage} offset ${off}`;
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int n from members m where m.organisation_id = ${orgId} and m.status = 'active' and m.is_financial
      and (${q.trim() === ""} or lower(${NAME}) like ${like} or lower(m.membership_no) like ${like})`;
  return { frozen: false, frozenAt: null, rows, total: n };
}

export async function updateRegisterSettings(org: Organisation, e: Election, staffId: string, cutoff: Date | null, publication: string, ip: string | null) {
  if (!["self_check", "members", "public"].includes(publication)) throw new RegisterError("Choose how the register is shown.");
  if (cutoff && Number.isNaN(cutoff.getTime())) throw new RegisterError("Enter a valid cut-off date and time.");
  if (await frozenRegister(e.id) && (cutoff?.getTime() ?? null) !== (e.financial_cutoff_at?.getTime() ?? null))
    throw new RegisterError("The register is frozen, so the cut-off can no longer change.");
  await sql.begin(async (tx) => {
    await tx`update elections set financial_cutoff_at = ${cutoff}, register_publication = ${publication} where id = ${e.id}`;
    await audit({ organisationId: org.id, electionId: e.id, actorType: "staff", actorId: staffId, action: "register.settings_changed",
      detail: { financial_cutoff_at: cutoff?.toISOString() ?? null, register_publication: publication,
        previous: { financial_cutoff_at: e.financial_cutoff_at?.toISOString() ?? null, register_publication: e.register_publication } }, ip }, tx);
  });
}

/** CSV of the frozen register for the Committee's records (contacts included; staff only). */
export async function registerCsv(registerId: string) {
  const rows = await sql<{ membership_no: string; full_name: string; grade: string | null; branch: string | null; email: string | null; status: string }[]>`
    select membership_no, full_name, grade, branch, email, case when removed_by_exception is not null then 'removed by exception'
      when added_by_exception is not null then 'added by exception' else 'frozen' end as status
    from voter_register_entries where register_id = ${registerId} order by membership_no`;
  const q = (v: string | null) => {
    let s = v ?? "";
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // keep spreadsheet formulas from running
    return `"${s.replace(/"/g, '""')}"`;
  };
  return ["membership_id,full_name,grade,branch,email,status", ...rows.map((r) => [r.membership_no, r.full_name, r.grade, r.branch, r.email, r.status].map(q).join(","))].join("\r\n");
}
