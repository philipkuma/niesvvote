// R1: submitting a nomination, sponsor and co-sponsor confirmation, and the candidate's uploaded documents.
//
// Flow: draft → (candidate submits) awaiting_sponsors → (both confirm) submitted.
// Submitting locks the answers; the candidate can take the form back to edit until both confirm,
// which cancels any confirmations. A decline returns the form to draft. Everything must happen
// inside the submission window.
import { sql, type Tx } from "./db";
import { audit } from "./audit";
import { sha256Hex } from "./crypto";
import { phases, positions, type Election, type FileSpec, type Phase, type Position } from "./elections";
import { candidateIssuanceBlocks, missingRequired, NominationError, prefillValue, type MemberLite, type NominationForm } from "./nominations";
import { putPrivate, sniffType } from "./storage";
import type { Organisation } from "./tenant";
import { mailMember, portalUrl } from "./member-mail";
import { fmtDateTime } from "./time";

export type Role = "sponsor" | "cosponsor";
/** Request bodies above ~4.5 MB are refused by the host before they reach the app. */
export const NOMINATION_FILE_MB = 4;
export const ROLE_LABEL: Record<Role | "agent", string> = { sponsor: "Sponsor", cosponsor: "Co-sponsor", agent: "Agent" };
const NO_FIELD: Record<Role | "agent", string> = { sponsor: "sponsor_membership_no", cosponsor: "cosponsor_membership_no", agent: "agent_membership_no" };

export type NominationFile = { id: string; kind: string; sha256: string; mime: string; size_bytes: number; uploaded_at: Date };
export type Endorsement = {
  id: string; nomination_form_id: string; role: Role; member_id: string; state: "pending" | "confirmed" | "declined" | "cancelled";
  requested_at: Date; decided_at: Date | null; decline_reason: string | null;
};
export type Party = { role: Role | "agent"; entered: string; member: MemberLite | null; problems: string[] };

const MEMBER_COLS = sql`id, membership_no, first_name, last_name, other_names, title, email, phone, grade, branch, is_financial, status`;

export function normaliseNo(v: unknown) {
  return String(v ?? "").toUpperCase().replace(/\s+/g, "");
}

export function sponsorRules(e: Election) {
  return { grades: e.nomination_form.sponsor_eligibility?.grades ?? ["Fellow"], must_be_financial: e.nomination_form.sponsor_eligibility?.must_be_financial ?? true };
}

/** When completed forms may be submitted and confirmed. A consequential office uses its own nomination dates. */
export function submissionWindow(ph: Phase[], pos?: Position | null) {
  if (pos?.is_consequential && pos.nomination_opens_at && pos.nomination_closes_at) return { opens: pos.nomination_opens_at, closes: pos.nomination_closes_at };
  const p = ph.find((x) => x.code === "nomination_submission");
  return { opens: p?.starts_at ?? null, closes: p?.ends_at ?? null };
}

function inWindow(ph: Phase[], now: Date, pos?: Position | null) {
  const w = submissionWindow(ph, pos);
  return !!w.opens && !!w.closes && now >= w.opens && now <= w.closes;
}

export function fileSpecs(e: Election, mode: NominationForm["mode"]): FileSpec[] {
  return (e.nomination_form.attachments ?? []).filter((f) => !f.modes || f.modes.includes(mode));
}

/** The answers as they will be locked: saved answers, with pre-filled values for fields never edited. */
export function effectiveData(e: Election, form: NominationForm, m: MemberLite): Record<string, unknown> {
  const out: Record<string, unknown> = { ...form.draft_data };
  for (const s of e.nomination_form.sections) for (const f of s.fields) {
    if (f.readonly && f.prefill) out[f.key] = prefillValue(f.prefill, m);
    else if (f.prefill && out[f.key] === undefined) out[f.key] = prefillValue(f.prefill, m);
  }
  return out;
}

async function memberByNo(orgId: string, no: string, tx: Tx = sql): Promise<MemberLite | null> {
  if (!no) return null;
  const [m] = await tx<MemberLite[]>`select ${MEMBER_COLS} from members where organisation_id = ${orgId} and upper(replace(membership_no, ' ', '')) = ${no}`;
  return m ?? null;
}

/** Looks up the sponsor, co-sponsor and agent on the register and lists what stops each from being accepted. */
export async function checkParties(orgId: string, e: Election, candidate: MemberLite, data: Record<string, unknown>, tx: Tx = sql): Promise<Party[]> {
  const rules = sponsorRules(e);
  const out: Party[] = [];
  for (const role of ["sponsor", "cosponsor", "agent"] as const) {
    const entered = normaliseNo(data[NO_FIELD[role]]);
    const m = await memberByNo(orgId, entered, tx);
    const problems: string[] = [];
    if (!entered) problems.push("Enter their membership number.");
    else if (!m) problems.push(`${entered} is not on the register of members.`);
    else {
      if (m.id === candidate.id) problems.push("You cannot name yourself.");
      if (m.status !== "active") problems.push("Their membership record is not active.");
      if (role !== "agent") {
        if (rules.grades.length && !rules.grades.some((g) => g.toLowerCase() === (m.grade ?? "").toLowerCase()))
          problems.push(`A ${ROLE_LABEL[role].toLowerCase()} must be a ${rules.grades.join(" or ")}. The register shows them as ${m.grade ?? "no grade"}.`);
        if (rules.must_be_financial && !m.is_financial) problems.push(`A ${ROLE_LABEL[role].toLowerCase()} must be a financial member. The register does not show them as financial.`);
        if (!m.email) problems.push("They have no email address on the register, so they cannot sign in to confirm. Ask them to contact the Committee.");
      }
    }
    out.push({ role, entered, member: m, problems });
  }
  const [sp, co] = out;
  if (sp.member && co.member && sp.member.id === co.member.id) co.problems.push("Your sponsor and co-sponsor must be different people.");
  return out;
}

export async function currentFiles(formId: string, tx: Tx = sql) {
  return tx<NominationFile[]>`select id, kind, sha256, mime, size_bytes, uploaded_at from nomination_files
    where nomination_form_id = ${formId} and superseded_at is null order by uploaded_at`;
}

export async function endorsementsForForm(formId: string, tx: Tx = sql) {
  return tx<(Endorsement & { name: string; membership_no: string })[]>`
    select e.*, concat_ws(' ', m.title, nullif(m.first_name, '-'), m.last_name) as name, m.membership_no
    from nomination_endorsements e join members m on m.id = e.member_id
    where e.nomination_form_id = ${formId} order by e.requested_at desc, e.role`;
}

export type Readiness = {
  missingFields: string[]; missingFiles: FileSpec[]; parties: Party[]; windowOpen: boolean; candidateBlocks: string[]; ready: boolean;
};

export async function readiness(org: Organisation, e: Election, form: NominationForm, m: MemberLite, now = new Date(), tx: Tx = sql): Promise<Readiness> {
  const ph = await phases(org.id, e.id, now, tx);
  const pos = (await positions(org.id, e.id, tx)).find((p) => p.id === form.position_id);
  const data = effectiveData(e, form, m);
  const missingFields = form.mode === "online" ? missingRequired(e, form.draft_data, m) : [];
  const have = new Set((await currentFiles(form.id, tx)).map((f) => f.kind));
  const missingFiles = fileSpecs(e, form.mode).filter((f) => f.required && !have.has(f.key));
  const parties = await checkParties(org.id, e, m, data, tx);
  const windowOpen = inWindow(ph, now, pos);
  const candidateBlocks = candidateIssuanceBlocks(e, m);
  const ready = windowOpen && !candidateBlocks.length && !missingFields.length && !missingFiles.length && parties.every((p) => !p.problems.length);
  return { missingFields, missingFiles, parties, windowOpen, candidateBlocks, ready };
}

function editable(form: NominationForm) {
  return form.state === "issued" || form.state === "draft";
}

export async function uploadNominationFile(
  org: Organisation, e: Election, m: MemberLite, form: NominationForm, kind: string, buf: Buffer, ip: string | null,
) {
  const spec = fileSpecs(e, form.mode).find((f) => f.key === kind);
  if (!spec) throw new NominationError("input", "Unknown document.");
  if (!editable(form)) throw new NominationError("locked", "Take the form back from your sponsors before changing documents.");
  if (buf.length > NOMINATION_FILE_MB * 1024 * 1024) throw new NominationError("upload_big", "The file is larger than 4 MB.");
  if (spec.accept === "image" && sniffType(buf)?.mime === "application/pdf") throw new NominationError("upload_photo", "Upload the photograph as a JPG or PNG image.");
  const stored = await putPrivate(org.id, "nomination-files", buf);
  await sql.begin(async (tx) => {
    const [f] = await tx<NominationForm[]>`select * from nomination_forms where id = ${form.id} for update`;
    if (!editable(f)) throw new NominationError("locked", "Take the form back from your sponsors before changing documents.");
    await tx`update nomination_files set superseded_at = now() where nomination_form_id = ${form.id} and kind = ${kind} and superseded_at is null`;
    const [row] = await tx<{ id: string }[]>`
      insert into nomination_files (organisation_id, nomination_form_id, kind, storage_key, sha256, mime, size_bytes, uploaded_by)
      values (${org.id}, ${form.id}, ${kind}, ${stored.key}, ${stored.sha256}, ${stored.mime}, ${stored.size}, ${m.id}) returning id`;
    if (f.state === "issued") await tx`update nomination_forms set state = 'draft', updated_at = now() where id = ${form.id}`;
    await audit({ organisationId: org.id, electionId: e.id, actorType: "member", actorId: m.id, action: "nomination.file_uploaded",
      targetType: "nomination_form", targetId: form.id, detail: { kind, file_id: row.id, sha256: stored.sha256, size: stored.size }, ip }, tx);
  });
}

/** Download-and-upload forms record only who the sponsor, co-sponsor and agent are; the rest is on the signed scan. */
export async function saveParties(orgId: string, e: Election, m: MemberLite, form: NominationForm, input: Record<string, string>, ip: string | null) {
  if (!editable(form)) throw new NominationError("locked", "Take the form back from your sponsors before changing it.");
  const next: Record<string, unknown> = { ...form.draft_data };
  for (const role of ["sponsor", "cosponsor", "agent"] as const) next[NO_FIELD[role]] = normaliseNo(input[NO_FIELD[role]]).slice(0, 30);
  await sql.begin(async (tx) => {
    const [u] = await tx`update nomination_forms set draft_data = ${tx.json(next as never)}, state = 'draft', updated_at = now()
      where id = ${form.id} and member_id = ${m.id} and state in ('issued','draft') returning id`;
    if (!u) throw new NominationError("locked", "This form can no longer be changed.");
    await audit({ organisationId: orgId, electionId: e.id, actorType: "member", actorId: m.id, action: "nomination.parties_saved",
      targetType: "nomination_form", targetId: form.id, ip }, tx);
  });
}

export async function sendForConfirmation(org: Organisation, e: Election, m: MemberLite, form: NominationForm, ip: string | null, now = new Date()) {
  const [pos] = (await positions(org.id, e.id)).filter((p) => p.id === form.position_id);
  const result = await sql.begin(async (tx) => {
    const [f] = await tx<NominationForm[]>`select * from nomination_forms where id = ${form.id} and member_id = ${m.id} for update`;
    if (!f || !editable(f)) throw new NominationError("state", "This form has already been submitted.");
    const r = await readiness(org, e, f, m, now, tx);
    if (!r.windowOpen) throw new NominationError("closed", "Submission is not open.");
    if (!r.ready) throw new NominationError("incomplete", "Complete everything listed on this page before submitting.");
    const locked = effectiveData(e, f, m);
    await tx`update nomination_endorsements set state = 'cancelled' where nomination_form_id = ${f.id} and state in ('pending','confirmed')`;
    const [sp, co] = r.parties;
    for (const p of [sp, co]) {
      await tx`insert into nomination_endorsements (organisation_id, election_id, nomination_form_id, role, member_id)
        values (${org.id}, ${e.id}, ${f.id}, ${p.role}, ${p.member!.id})`;
    }
    await tx`update nomination_forms set state = 'awaiting_sponsors', locked_data = ${tx.json(locked as never)}, sent_for_confirmation_at = now(), updated_at = now()
      where id = ${f.id}`;
    await audit({ organisationId: org.id, electionId: e.id, actorType: "member", actorId: m.id, action: "nomination.sent_for_confirmation",
      targetType: "nomination_form", targetId: f.id,
      detail: { sponsor: sp.member!.membership_no, cosponsor: co.member!.membership_no, agent: r.parties[2].member!.membership_no, data_sha256: sha256Hex(stableJson(locked)) }, ip }, tx);
    return { sp: sp.member!, co: co.member! };
  });
  const ph = await phases(org.id, e.id, now);
  const closes = submissionWindow(ph, pos).closes;
  const candidate = fullName(m);
  for (const [role, s] of [["sponsor", result.sp], ["cosponsor", result.co]] as const) {
    await mailMember(org, s.email, `Please confirm: ${ROLE_LABEL[role].toLowerCase()} for ${candidate}`,
      `Dear ${fullName(s)},\n\n${candidate} (${m.membership_no}) has named you as **${ROLE_LABEL[role].toLowerCase()}** on their nomination form for the office of ${pos?.title ?? "the office stated"} (form ${form.serial_no}).\n\nPlease sign in to the election portal to read the form and confirm or decline. The nomination is not complete until you respond${closes ? `, and you must do so by **${fmtDateTime(closes, org.time_zone)}**` : ""}.\n\n[Review the nomination](${portalUrl(org, "/portal/sponsorships")})\n\nSign in with your membership ID and surname. If you did not agree to this, choose Decline and give a short reason.`);
  }
  await mailMember(org, m.email, `Your nomination form ${form.serial_no} is with your sponsors`,
    `Dear ${candidate},\n\nYour nomination form ${form.serial_no} for the office of ${pos?.title ?? ""} has been sent to your sponsor, ${fullName(result.sp)}, and co-sponsor, ${fullName(result.co)}, for confirmation.\n\nYour nomination is submitted once both have confirmed${closes ? `, which must happen by **${fmtDateTime(closes, org.time_zone)}**` : ""}. We will email you when each responds.\n\n[View your form](${portalUrl(org, `/portal/nominations/${form.id}`)})`);
}

export async function takeBack(org: Organisation, e: Election, m: MemberLite, form: NominationForm, ip: string | null) {
  const sponsors = await sql.begin(async (tx) => {
    const [f] = await tx<NominationForm[]>`select * from nomination_forms where id = ${form.id} and member_id = ${m.id} for update`;
    if (!f || f.state !== "awaiting_sponsors") throw new NominationError("state", "This form cannot be taken back now.");
    const cancelled = await tx<{ member_id: string; state: string }[]>`
      update nomination_endorsements set state = 'cancelled' where nomination_form_id = ${f.id} and state in ('pending','confirmed') returning member_id, state`;
    await tx`update nomination_forms set state = 'draft', updated_at = now() where id = ${f.id}`;
    await audit({ organisationId: org.id, electionId: e.id, actorType: "member", actorId: m.id, action: "nomination.taken_back",
      targetType: "nomination_form", targetId: f.id, ip }, tx);
    return cancelled;
  });
  for (const s of sponsors) {
    const [sm] = await sql<MemberLite[]>`select ${MEMBER_COLS} from members where id = ${s.member_id}`;
    await mailMember(org, sm?.email ?? null, `No action needed: ${fullName(m)} has withdrawn the request`,
      `Dear ${fullName(sm)},\n\n${fullName(m)} has taken back nomination form ${form.serial_no} to make changes${s.state === "confirmed" ? ", so your earlier confirmation no longer applies" : ""}. If they send it to you again, you will receive a new email.`);
  }
}

export async function sponsorRequests(orgId: string, memberId: string) {
  return sql<(Endorsement & { serial_no: string; position: string; candidate: string; candidate_no: string; form_state: string })[]>`
    select en.*, f.serial_no, p.title as position, f.state as form_state, c.membership_no as candidate_no,
      concat_ws(' ', c.title, nullif(c.first_name, '-'), c.last_name) as candidate
    from nomination_endorsements en
    join nomination_forms f on f.id = en.nomination_form_id
    join positions p on p.id = f.position_id
    join members c on c.id = f.member_id
    where en.organisation_id = ${orgId} and en.member_id = ${memberId} and en.state <> 'cancelled'
    order by en.state = 'pending' desc, en.requested_at desc`;
}

/** What a sponsor sees: the candidate's locked answers for one request addressed to them. */
export async function requestForSponsor(orgId: string, memberId: string, endorsementId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(endorsementId)) return null;
  const [r] = await sql<(Endorsement & { serial_no: string; position: string; position_id: string; locked_data: Record<string, unknown>; candidate: string; candidate_no: string; form_state: string })[]>`
    select en.*, f.serial_no, p.title as position, f.position_id, f.locked_data, f.state as form_state, c.membership_no as candidate_no,
      concat_ws(' ', c.title, nullif(c.first_name, '-'), c.last_name) as candidate
    from nomination_endorsements en join nomination_forms f on f.id = en.nomination_form_id
    join positions p on p.id = f.position_id join members c on c.id = f.member_id
    where en.id = ${endorsementId} and en.organisation_id = ${orgId} and en.member_id = ${memberId}`;
  return r ?? null;
}

export async function decideEndorsement(
  org: Organisation, e: Election, sponsor: MemberLite, endorsementId: string, confirm: boolean, reason: string,
  ip: string | null, ua: string | null, now = new Date(),
) {
  if (!confirm && !reason.trim()) throw new NominationError("reason", "Give a short reason for declining.");
  const ph = await phases(org.id, e.id, now);
  const allPos = await positions(org.id, e.id);
  const rules = sponsorRules(e);
  const out = await sql.begin(async (tx) => {
    const [en] = await tx<Endorsement[]>`select * from nomination_endorsements where id = ${endorsementId} and organisation_id = ${org.id}
      and member_id = ${sponsor.id} for update`;
    if (!en) throw new NominationError("missing", "That request was not found.");
    if (en.state !== "pending") throw new NominationError("decided", "You have already responded to this request.");
    const [f] = await tx<NominationForm[]>`select * from nomination_forms where id = ${en.nomination_form_id} for update`;
    if (f.state !== "awaiting_sponsors") throw new NominationError("state", "This nomination is no longer waiting for you.");
    if (!inWindow(ph, now, allPos.find((p) => p.id === f.position_id))) throw new NominationError("closed", "The submission period has closed.");
    if (confirm) {
      if (sponsor.status !== "active" || (rules.must_be_financial && !sponsor.is_financial)
        || (rules.grades.length && !rules.grades.some((g) => g.toLowerCase() === (sponsor.grade ?? "").toLowerCase())))
        throw new NominationError("sponsor_ineligible", "Your membership record no longer meets the requirements for a sponsor.");
    }
    await tx`update nomination_endorsements set state = ${confirm ? "confirmed" : "declined"}, decided_at = now(),
      decline_reason = ${confirm ? null : reason.trim().slice(0, 500)}, ip = ${ip}, user_agent = ${ua?.slice(0, 300) ?? null} where id = ${en.id}`;
    await audit({ organisationId: org.id, electionId: e.id, actorType: "member", actorId: sponsor.id,
      action: confirm ? "nomination.endorsement_confirmed" : "nomination.endorsement_declined", targetType: "nomination_form", targetId: f.id,
      reason: confirm ? null : reason.trim().slice(0, 500), detail: { endorsement_id: en.id, role: en.role }, ip }, tx);

    if (!confirm) {
      await tx`update nomination_endorsements set state = 'cancelled' where nomination_form_id = ${f.id} and state in ('pending','confirmed')`;
      await tx`update nomination_forms set state = 'draft', updated_at = now() where id = ${f.id}`;
      return { form: f, role: en.role, complete: false, declined: true };
    }
    const live = await tx<Endorsement[]>`select * from nomination_endorsements where nomination_form_id = ${f.id} and state in ('pending','confirmed')`;
    if (live.length === 2 && live.every((x) => x.state === "confirmed")) {
      const files = await currentFiles(f.id, tx);
      const hash = sha256Hex(stableJson({
        serial_no: f.serial_no, data: f.locked_data, files: files.map((x) => ({ kind: x.kind, sha256: x.sha256 })).sort((a, b) => a.kind.localeCompare(b.kind)),
        endorsements: live.map((x) => ({ role: x.role, member_id: x.member_id, decided_at: x.id === en.id ? now.toISOString() : x.decided_at?.toISOString() })).sort((a, b) => a.role.localeCompare(b.role)),
      }));
      await tx`update nomination_forms set state = 'submitted', submitted_at = now(), submission_hash = ${hash}, updated_at = now() where id = ${f.id}`;
      await audit({ organisationId: org.id, electionId: e.id, actorType: "member", actorId: sponsor.id, action: "nomination.submitted",
        targetType: "nomination_form", targetId: f.id, detail: { submission_hash: hash, serial_no: f.serial_no }, ip }, tx);
      return { form: f, role: en.role, complete: true, declined: false, hash };
    }
    return { form: f, role: en.role, complete: false, declined: false };
  });

  const [cand] = await sql<MemberLite[]>`select ${MEMBER_COLS} from members where id = ${out.form.member_id}`;
  const link = `[View your form](${portalUrl(org, `/portal/nominations/${out.form.id}`)})`;
  const who = `${fullName(sponsor)} (your ${ROLE_LABEL[out.role].toLowerCase()})`;
  if (out.declined) {
    await mailMember(org, cand.email, `${ROLE_LABEL[out.role]} declined: nomination form ${out.form.serial_no}`,
      `Dear ${fullName(cand)},\n\n${who} has declined to confirm your nomination. Their reason: "${reason.trim().slice(0, 500)}"\n\nYour form is back with you as a draft. You can name a different ${ROLE_LABEL[out.role].toLowerCase()} and submit it again before the closing date.\n\n${link}`);
  } else if (out.complete) {
    const [p] = await sql<{ title: string }[]>`select title from positions where id = ${out.form.position_id}`;
    await mailMember(org, cand.email, `Nomination received: form ${out.form.serial_no}`,
      `Dear ${fullName(cand)},\n\nYour nomination for the office of ${p?.title ?? ""} is now **submitted**. Your sponsor and co-sponsor have both confirmed.\n\n| Detail | |\n| --- | --- |\n| Form | ${out.form.serial_no} |\n| Submitted | ${fmtDateTime(now, org.time_zone)} |\n| Reference | ${out.hash!.slice(0, 16).toUpperCase()} |\n\nKeep this email as your acknowledgement. The Electoral Committee will screen all nominations after the closing date and publish the provisional list of candidates.\n\n${link}`);
  } else {
    await mailMember(org, cand.email, `${ROLE_LABEL[out.role]} confirmed: nomination form ${out.form.serial_no}`,
      `Dear ${fullName(cand)},\n\n${who} has confirmed your nomination. It will be submitted as soon as the other confirmation arrives.\n\n${link}`);
  }
  return out;
}

export function fullName(m: Pick<MemberLite, "title" | "first_name" | "last_name"> | undefined | null) {
  if (!m) return "Member";
  return [m.title, m.first_name !== "-" ? m.first_name : null, m.last_name].filter(Boolean).join(" ");
}

export function stableJson(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return `[${v.map(stableJson).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`).join(",")}}`;
}

/** Staff view: every form with its submission progress. */
export async function submissionRows(orgId: string) {
  return sql<{
    id: string; serial_no: string; state: string; mode: string; member_name: string; membership_no: string; position: string;
    sent_for_confirmation_at: Date | null; submitted_at: Date | null; files: number;
    sponsor_state: string | null; cosponsor_state: string | null;
  }[]>`
    select f.id, f.serial_no, f.state, f.mode, f.sent_for_confirmation_at, f.submitted_at, m.membership_no, p.title as position,
      concat_ws(' ', m.title, nullif(m.first_name, '-'), m.last_name) as member_name,
      (select count(*)::int from nomination_files x where x.nomination_form_id = f.id and x.superseded_at is null) as files,
      (select state from nomination_endorsements x where x.nomination_form_id = f.id and x.role = 'sponsor' order by requested_at desc limit 1) as sponsor_state,
      (select state from nomination_endorsements x where x.nomination_form_id = f.id and x.role = 'cosponsor' order by requested_at desc limit 1) as cosponsor_state
    from nomination_forms f join members m on m.id = f.member_id join positions p on p.id = f.position_id
    where f.organisation_id = ${orgId}
    order by case f.state when 'submitted' then 0 when 'awaiting_sponsors' then 1 when 'draft' then 2 else 3 end, f.serial_no`;
}
