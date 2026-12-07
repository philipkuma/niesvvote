// R2 screening and R1 leftovers: withdrawal, nominations received by email, screening checklist and
// decisions, clarification requests, and the provisional and final candidate lists.
import { sql, type Tx } from "./db";
import { audit } from "./audit";
import { sha256Hex } from "./crypto";
import { phases, positions, type Election } from "./elections";
import { NominationError, type MemberLite, type NominationForm } from "./nominations";
import { createNotice, publishDirect, submitForApproval } from "./notices";
import { putPrivate } from "./storage";
import type { Organisation } from "./tenant";
import { mailMember, portalUrl } from "./member-mail";
import { checkParties, currentFiles, endorsementsForForm, fileSpecs, fullName, normaliseNo, stableJson, submissionWindow } from "./submission";
import { fmtDateTime } from "./time";

export type CheckItem = { key: string; label: string; hint?: string; auto?: "grade" | "financial" | "sponsors" | "documents" | "on_time" };
export type CheckResult = "met" | "not_met" | "na";
export type Review = {
  id: string; nomination_form_id: string; checklist: Record<string, { result: CheckResult; note?: string }>; recommendation: "eligible" | "ineligible";
  reason: string; state: "recommended" | "approved" | "returned" | "superseded"; recommended_by: string; recommended_at: Date;
  decided_by: string | null; decided_at: Date | null; decision_note: string | null; owner_override: boolean;
};
export type Clarification = {
  id: string; nomination_form_id: string; question: string; asked_by: string; asked_at: Date; respond_by: Date;
  state: "open" | "answered" | "closed"; response: string | null; response_file_id: string | null; responded_at: Date | null;
};

const MEMBER_COLS = sql`id, membership_no, first_name, last_name, other_names, title, email, phone, grade, branch, is_financial, status`;

export function checklist(e: Election): CheckItem[] {
  return (e.nomination_form as { screening?: { checklist?: CheckItem[] } }).screening?.checklist ?? [];
}

async function formById(orgId: string, id: string, tx: Tx = sql) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [f] = await tx<NominationForm[]>`select * from nomination_forms where id = ${id} and organisation_id = ${orgId}`;
  return f ?? null;
}

async function memberById(id: string, tx: Tx = sql) {
  const [m] = await tx<MemberLite[]>`select ${MEMBER_COLS} from members where id = ${id}`;
  return m;
}

// ── Withdrawal ────────────────────────────────────────────────────────────────

export async function finalListPublished(electionId: string, tx: Tx = sql) {
  const [r] = await tx`select 1 from candidate_lists l join notices n on n.id = l.notice_id
    where l.election_id = ${electionId} and l.kind = 'final' and n.state = 'published' limit 1`;
  return !!r;
}

export async function withdrawNomination(org: Organisation, e: Election, m: MemberLite, form: NominationForm, reason: string, ip: string | null) {
  if (!["issued", "draft", "awaiting_sponsors", "submitted"].includes(form.state)) throw new NominationError("state", "This nomination cannot be withdrawn.");
  if (await finalListPublished(e.id)) throw new NominationError("final_published", "The final list has been published. Contact the Electoral Committee to withdraw.");
  const notify = await sql.begin(async (tx) => {
    const [f] = await tx<NominationForm[]>`select * from nomination_forms where id = ${form.id} and member_id = ${m.id} for update`;
    if (!f || !["issued", "draft", "awaiting_sponsors", "submitted"].includes(f.state)) throw new NominationError("state", "This nomination cannot be withdrawn.");
    const cancelled = await tx<{ member_id: string }[]>`update nomination_endorsements set state = 'cancelled'
      where nomination_form_id = ${f.id} and state = 'pending' returning member_id`;
    await tx`update nomination_forms set state = 'withdrawn', withdrawn_at = now(), withdrawal_reason = ${reason.trim().slice(0, 500) || null}, updated_at = now() where id = ${f.id}`;
    await tx`update screening_reviews set state = 'superseded' where nomination_form_id = ${f.id} and state = 'recommended'`;
    await audit({ organisationId: org.id, electionId: e.id, actorType: "member", actorId: m.id, action: "nomination.withdrawn",
      targetType: "nomination_form", targetId: f.id, reason: reason.trim().slice(0, 500) || null, detail: { from_state: f.state }, ip }, tx);
    return cancelled;
  });
  for (const c of notify) {
    const s = await memberById(c.member_id);
    await mailMember(org, s?.email ?? null, `No action needed: ${fullName(m)} has withdrawn`,
      `Dear ${fullName(s)},\n\n${fullName(m)} has withdrawn nomination form ${form.serial_no}, so your confirmation is no longer needed.`);
  }
  await mailMember(org, m.email, `Nomination withdrawn: form ${form.serial_no}`,
    `Dear ${fullName(m)},\n\nYour nomination (form ${form.serial_no}) has been withdrawn at your request on ${fmtDateTime(new Date(), org.time_zone)}. If you did not do this, contact the Electoral Committee immediately at ${org.contacts.email ?? "the Committee's email address"}.`);
}

// ── Nominations received by email ─────────────────────────────────────────────

export type EmailNominationInput = {
  memberNo: string; positionId: string; receivedAt: Date; sponsorNo: string; cosponsorNo: string; agentNo: string;
  files: Array<{ kind: string; buf: Buffer }>; acknowledgeProblems: boolean;
};

/** The Committee records a nomination that reached it by email, with the scanned form and documents. */
export async function recordEmailNomination(org: Organisation, e: Election, staffId: string, input: EmailNominationInput, ip: string | null) {
  const [m] = await sql<MemberLite[]>`select ${MEMBER_COLS} from members where organisation_id = ${org.id} and upper(replace(membership_no, ' ', '')) = ${normaliseNo(input.memberNo)}`;
  if (!m) throw new NominationError("member", `${normaliseNo(input.memberNo)} is not on the register.`);
  const [pos] = (await positions(org.id, e.id)).filter((p) => p.id === input.positionId);
  if (!pos) throw new NominationError("position", "Choose the office.");
  if (Number.isNaN(input.receivedAt.getTime()) || input.receivedAt > new Date()) throw new NominationError("received", "Enter when the email was received.");
  const data = { sponsor_membership_no: normaliseNo(input.sponsorNo), cosponsor_membership_no: normaliseNo(input.cosponsorNo), agent_membership_no: normaliseNo(input.agentNo) };
  const parties = await checkParties(org.id, e, m, data);
  const problems = parties.flatMap((p) => p.problems.map((x) => `${p.role}: ${x}`));
  const close = submissionWindow(await phases(org.id, e.id), pos).closes;
  if (close && input.receivedAt > close) problems.push("Received after the closing date for submission.");
  if (problems.length && !input.acknowledgeProblems) throw new NominationError("problems", problems.join(" "));
  if (!input.files.some((f) => f.kind === "signed_form")) throw new NominationError("files", "Attach the nomination form received by email.");
  const allowed = new Set(fileSpecs(e, "download_upload").map((f) => f.key));
  const stored: Array<{ kind: string; s: Awaited<ReturnType<typeof putPrivate>> }> = [];
  for (const f of input.files) {
    if (!allowed.has(f.kind) || f.buf.length === 0) continue;
    stored.push({ kind: f.kind, s: await putPrivate(org.id, "nomination-files", f.buf) });
  }
  return sql.begin(async (tx) => {
    const [dup] = await tx`select id, state from nomination_forms where election_id = ${e.id} and position_id = ${pos.id} and member_id = ${m.id} for update`;
    const year = e.slug.match(/20\d\d/)?.[0] ?? new Date().getFullYear().toString();
    let id: string; let serial: string;
    if (dup) {
      const [f] = await tx<NominationForm[]>`select * from nomination_forms where id = ${dup.id}`;
      if (["awaiting_sponsors", "submitted"].includes(f.state)) throw new NominationError("duplicate", `This member already has a nomination in progress or submitted (${f.serial_no}).`);
      id = f.id; serial = f.serial_no;
      await tx`update nomination_endorsements set state = 'cancelled' where nomination_form_id = ${id} and state in ('pending','confirmed')`;
    } else {
      const [r] = await tx<{ v: number }[]>`insert into serial_counters (election_id, next_value) values (${e.id}, 2)
        on conflict (election_id) do update set next_value = serial_counters.next_value + 1 returning next_value - 1 as v`;
      serial = `${org.short_name}-${year}-${String(r.v).padStart(4, "0")}`;
      [{ id }] = await tx<{ id: string }[]>`insert into nomination_forms (organisation_id, election_id, position_id, member_id, serial_no, mode, state, issued_at)
        values (${org.id}, ${e.id}, ${pos.id}, ${m.id}, ${serial}, 'download_upload', 'draft', ${input.receivedAt}) returning id`;
    }
    for (const f of stored) {
      await tx`update nomination_files set superseded_at = now() where nomination_form_id = ${id} and kind = ${f.kind} and superseded_at is null`;
      await tx`insert into nomination_files (organisation_id, nomination_form_id, kind, storage_key, sha256, mime, size_bytes)
        values (${org.id}, ${id}, ${f.kind}, ${f.s.key}, ${f.s.sha256}, ${f.s.mime}, ${f.s.size})`;
    }
    const files = await currentFiles(id, tx);
    const hash = sha256Hex(stableJson({ serial_no: serial, data, files: files.map((x) => ({ kind: x.kind, sha256: x.sha256 })).sort((a, b) => a.kind.localeCompare(b.kind)), received_at: input.receivedAt.toISOString(), channel: "email" }));
    await tx`update nomination_forms set state = 'submitted', mode = 'download_upload', channel = 'email', draft_data = ${tx.json(data)}, locked_data = ${tx.json(data)},
      sent_for_confirmation_at = null, submitted_at = ${input.receivedAt}, submission_hash = ${hash}, recorded_by = ${staffId}, updated_at = now() where id = ${id}`;
    await audit({ organisationId: org.id, electionId: e.id, actorType: "staff", actorId: staffId, action: "nomination.recorded_from_email",
      targetType: "nomination_form", targetId: id, detail: { serial_no: serial, member: m.membership_no, received_at: input.receivedAt.toISOString(), problems, submission_hash: hash }, ip }, tx);
    return { id, serial, problems };
  });
}

// ── Screening ─────────────────────────────────────────────────────────────────

export type Evidence = { auto: Record<string, { result: CheckResult; detail: string }>; flags: string[] };

/** What the system can check from the register and the form. Never decides on its own: a reviewer records every result. */
export async function evidence(org: Organisation, e: Election, form: NominationForm): Promise<Evidence> {
  const m = await memberById(form.member_id);
  const data = (form.locked_data ?? form.draft_data) as Record<string, unknown>;
  const auto: Evidence["auto"] = {};
  const flags: string[] = [];
  const grades = e.candidate_eligibility.grades ?? [];
  const gradeOk = !grades.length || grades.some((g) => g.toLowerCase() === (m.grade ?? "").toLowerCase());
  const close = submissionWindow(await phases(org.id, e.id), (await positions(org.id, e.id)).find((p) => p.id === form.position_id)).closes;
  const files = await currentFiles(form.id);
  const missing = fileSpecs(e, form.mode).filter((s) => s.required && !files.some((f) => f.kind === s.key));
  const ends = (await endorsementsForForm(form.id)).filter((x) => x.state === "confirmed");
  const parties = await checkParties(org.id, e, m, data);
  const sponsorProblems = parties.slice(0, 2).flatMap((p) => p.problems);
  for (const item of checklist(e)) {
    if (item.auto === "grade") auto[item.key] = { result: gradeOk ? "met" : "not_met", detail: `Register grade: ${m.grade ?? "none"}` };
    if (item.auto === "financial") auto[item.key] = { result: m.is_financial ? "met" : "not_met", detail: `Register: ${m.is_financial ? "financial" : "not financial"} today` };
    if (item.auto === "documents") auto[item.key] = { result: missing.length ? "not_met" : "met", detail: missing.length ? `Missing: ${missing.map((x) => x.label).join("; ")}` : "All required documents uploaded" };
    if (item.auto === "on_time") {
      const ok = !!form.submitted_at && (!close || form.submitted_at <= close);
      auto[item.key] = { result: ok ? "met" : "not_met", detail: form.submitted_at ? `Submitted ${fmtDateTime(form.submitted_at, org.time_zone)}${form.channel === "email" ? " (received by email)" : ""}` : "Not submitted" };
    }
    if (item.auto === "sponsors") {
      const confirmed = form.channel === "email" ? "Signatures to be checked on the emailed form" : `${ends.length} of 2 confirmed online`;
      const ok = !sponsorProblems.length && (form.channel === "email" || ends.length === 2);
      auto[item.key] = { result: ok ? "met" : "not_met", detail: `${confirmed}${sponsorProblems.length ? `. ${sponsorProblems.join(" ")}` : ""}` };
    }
  }
  // Mismatches between the form and the register are flagged, never acted on.
  const formGrade = String(data.grade ?? "").trim();
  if (formGrade && m.grade && formGrade.toLowerCase() !== m.grade.toLowerCase()) flags.push(`Form says grade "${formGrade}"; register says "${m.grade}".`);
  const name = String(data.full_name ?? "").toLowerCase();
  if (name && !name.includes(m.last_name.toLowerCase())) flags.push(`Name on form "${data.full_name}" does not contain the register surname "${m.last_name}".`);
  for (const role of ["sponsor", "cosponsor", "agent"] as const) {
    const p = parties.find((x) => x.role === role)!;
    const typed = String(data[`${role}_full_name`] ?? "").toLowerCase();
    if (typed && p.member && !typed.includes(p.member.last_name.toLowerCase())) flags.push(`${role === "cosponsor" ? "Co-sponsor" : role[0].toUpperCase() + role.slice(1)} name on form "${data[`${role}_full_name`]}" does not match the register (${fullName(p.member)}, ${p.member.membership_no}).`);
    if (role === "agent" && p.problems.length) flags.push(`Agent: ${p.problems.join(" ")}`);
  }
  const years = Number(data.years_on_grade);
  if (data.years_on_grade !== undefined && (!Number.isFinite(years) || years < 0 || years > 70)) flags.push(`Years on grade "${data.years_on_grade}" is not a plausible number.`);
  if (String(data.council_service ?? "").trim() && !/^\s*(no|none|nil|n\/a)\b/i.test(String(data.council_service)) && !files.some((f) => f.kind === "council_resignation"))
    flags.push("Candidate describes Council service but has not uploaded a resignation letter. Check guidelines 2 V and VI.");
  return { auto, flags };
}

export async function liveReview(formId: string, tx: Tx = sql) {
  const [r] = await tx<Review[]>`select * from screening_reviews where nomination_form_id = ${formId} and state in ('recommended','approved')`;
  return r ?? null;
}

export async function reviewsForForm(formId: string) {
  return sql<(Review & { recommender: string; decider: string | null })[]>`
    select r.*, a.full_name as recommender, b.full_name as decider from screening_reviews r
    join staff_users a on a.id = r.recommended_by left join staff_users b on b.id = r.decided_by
    where r.nomination_form_id = ${formId} order by r.recommended_at desc`;
}

export class ScreeningError extends Error {}

export async function recommend(
  org: Organisation, e: Election, staffId: string, formId: string,
  input: { checklist: Record<string, { result: string; note?: string }>; recommendation: string; reason: string }, ip: string | null,
) {
  const items = checklist(e);
  const clean: Review["checklist"] = {};
  for (const i of items) {
    const v = input.checklist[i.key];
    if (!v || !["met", "not_met", "na"].includes(v.result)) throw new ScreeningError(`Record a result for: ${i.label}`);
    clean[i.key] = { result: v.result as CheckResult, ...(v.note?.trim() ? { note: v.note.trim().slice(0, 1000) } : {}) };
  }
  if (input.recommendation !== "eligible" && input.recommendation !== "ineligible") throw new ScreeningError("Choose eligible or ineligible.");
  if (!input.reason.trim()) throw new ScreeningError("Give the reasons for the recommendation.");
  const notMet = items.filter((i) => clean[i.key].result === "not_met");
  if (input.recommendation === "eligible" && notMet.length)
    throw new ScreeningError(`You marked ${notMet.map((i) => `"${i.label}"`).join(", ")} as not met. A candidate cannot be recommended eligible while a requirement is not met.`);
  return sql.begin(async (tx) => {
    const f = await formById(org.id, formId, tx);
    if (!f || f.election_id !== e.id) throw new ScreeningError("Nomination not found.");
    if (f.state !== "submitted") throw new ScreeningError("Only submitted nominations can be screened.");
    const live = await liveReview(f.id, tx);
    if (live) throw new ScreeningError(live.state === "approved" ? "This nomination already has an approved decision." : "A recommendation is already waiting for approval.");
    const [r] = await tx<{ id: string }[]>`insert into screening_reviews (organisation_id, election_id, nomination_form_id, checklist, recommendation, reason, recommended_by)
      values (${org.id}, ${e.id}, ${f.id}, ${tx.json(clean)}, ${input.recommendation}, ${input.reason.trim().slice(0, 2000)}, ${staffId}) returning id`;
    await audit({ organisationId: org.id, electionId: e.id, actorType: "staff", actorId: staffId, action: "screening.recommended", targetType: "nomination_form", targetId: f.id,
      reason: input.reason.trim().slice(0, 2000), detail: { review_id: r.id, recommendation: input.recommendation, checklist: clean }, ip }, tx);
    return r;
  });
}

/** A second person approves or returns a recommendation. The owner may approve their own; that is recorded as an override. */
export async function decide(org: Organisation, e: Election, staffId: string, reviewId: string, approve: boolean, note: string, owner: boolean, ip: string | null) {
  if (!approve && !note.trim()) throw new ScreeningError("Say why you are returning the recommendation.");
  return sql.begin(async (tx) => {
    const [r] = await tx<Review[]>`select * from screening_reviews where id = ${reviewId} and organisation_id = ${org.id} for update`;
    if (!r || r.state !== "recommended") throw new ScreeningError("This recommendation is not waiting for a decision.");
    const self = r.recommended_by === staffId;
    if (self && !owner) throw new ScreeningError("Another Committee member must approve your recommendation.");
    const f = await formById(org.id, r.nomination_form_id, tx);
    if (!f || f.state !== "submitted") throw new ScreeningError("This nomination is no longer submitted.");
    await tx`update screening_reviews set state = ${approve ? "approved" : "returned"}, decided_by = ${staffId}, decided_at = now(),
      decision_note = ${note.trim().slice(0, 2000) || null}, owner_override = ${self} where id = ${r.id}`;
    if (approve) await tx`update nomination_forms set screening_outcome = ${r.recommendation}, screened_at = now(), updated_at = now() where id = ${f.id}`;
    await audit({ organisationId: org.id, electionId: e.id, actorType: "staff", actorId: staffId, action: approve ? "screening.approved" : "screening.returned",
      targetType: "nomination_form", targetId: f.id, reason: note.trim() || null, detail: { review_id: r.id, recommendation: r.recommendation, ...(self ? { owner_override: true } : {}) }, ip }, tx);
    return { approved: approve, outcome: r.recommendation };
  });
}

/** Sets aside an approved decision, for example after a ruling on a claim. Needs a reason; the nomination is screened again. */
export async function reopenScreening(org: Organisation, e: Election, staffId: string, formId: string, reason: string, ip: string | null) {
  if (!reason.trim()) throw new ScreeningError("Give the reason, such as the case number of the ruling.");
  await sql.begin(async (tx) => {
    const [r] = await tx<Review[]>`update screening_reviews set state = 'superseded' where nomination_form_id = ${formId} and organisation_id = ${org.id} and state = 'approved' returning *`;
    if (!r) throw new ScreeningError("There is no approved decision to set aside.");
    await tx`update nomination_forms set screening_outcome = null, screened_at = null, updated_at = now() where id = ${formId}`;
    await audit({ organisationId: org.id, electionId: e.id, actorType: "staff", actorId: staffId, action: "screening.reopened", targetType: "nomination_form", targetId: formId,
      reason: reason.trim().slice(0, 1000), detail: { review_id: r.id, previous: r.recommendation }, ip }, tx);
  });
}

// ── Clarification ─────────────────────────────────────────────────────────────

export async function clarificationsForForm(formId: string, tx: Tx = sql) {
  return tx<Clarification[]>`select * from clarifications where nomination_form_id = ${formId} order by asked_at desc`;
}

export async function askClarification(org: Organisation, e: Election, staffId: string, formId: string, question: string, respondBy: Date, ip: string | null) {
  if (!question.trim()) throw new ScreeningError("Write the question for the candidate.");
  if (Number.isNaN(respondBy.getTime()) || respondBy <= new Date()) throw new ScreeningError("Set a response deadline in the future.");
  const f = await formById(org.id, formId);
  if (!f || f.state !== "submitted") throw new ScreeningError("Clarification can only be requested on a submitted nomination.");
  const c = await sql.begin(async (tx) => {
    const [c] = await tx<{ id: string }[]>`insert into clarifications (organisation_id, nomination_form_id, question, asked_by, respond_by)
      values (${org.id}, ${f.id}, ${question.trim().slice(0, 3000)}, ${staffId}, ${respondBy}) returning id`;
    await audit({ organisationId: org.id, electionId: e.id, actorType: "staff", actorId: staffId, action: "screening.clarification_requested",
      targetType: "nomination_form", targetId: f.id, detail: { clarification_id: c.id, respond_by: respondBy.toISOString() }, ip }, tx);
    return c;
  });
  const m = await memberById(f.member_id);
  await mailMember(org, m.email, `Clarification needed: nomination form ${f.serial_no}`,
    `Dear ${fullName(m)},\n\nThe Electoral Committee is screening your nomination and needs a clarification:\n\n"${question.trim().slice(0, 3000)}"\n\nPlease respond on the portal by **${fmtDateTime(respondBy, org.time_zone)}**. You can attach a document if it helps.\n\n[Respond on the portal](${portalUrl(org, `/portal/nominations/${f.id}`)})`);
  return c;
}

export async function answerClarification(org: Organisation, e: Election, m: MemberLite, clarificationId: string, response: string, file: Buffer | null, ip: string | null, now = new Date()) {
  if (!response.trim()) throw new NominationError("response", "Write your response.");
  const [c] = await sql<(Clarification & { member_id: string })[]>`select c.*, f.member_id from clarifications c join nomination_forms f on f.id = c.nomination_form_id
    where c.id = ${clarificationId} and c.organisation_id = ${org.id}`;
  if (!c || c.member_id !== m.id) throw new NominationError("missing", "That request was not found.");
  if (c.state !== "open") throw new NominationError("answered", "You have already responded.");
  if (now > c.respond_by) throw new NominationError("late", "The deadline for this response has passed. Contact the Electoral Committee.");
  const stored = file && file.length ? await putPrivate(org.id, "nomination-files", file) : null;
  await sql.begin(async (tx) => {
    let fileId: string | null = null;
    if (stored) {
      [{ id: fileId }] = await tx<{ id: string }[]>`insert into nomination_files (organisation_id, nomination_form_id, kind, storage_key, sha256, mime, size_bytes, uploaded_by)
        values (${org.id}, ${c.nomination_form_id}, ${`clarification-${c.id}`}, ${stored.key}, ${stored.sha256}, ${stored.mime}, ${stored.size}, ${m.id}) returning id`;
    }
    const [u] = await tx`update clarifications set state = 'answered', response = ${response.trim().slice(0, 5000)}, response_file_id = ${fileId}, responded_at = now()
      where id = ${c.id} and state = 'open' returning id`;
    if (!u) throw new NominationError("answered", "You have already responded.");
    await audit({ organisationId: org.id, electionId: e.id, actorType: "member", actorId: m.id, action: "screening.clarification_answered",
      targetType: "nomination_form", targetId: c.nomination_form_id, detail: { clarification_id: c.id, file_sha256: stored?.sha256 ?? null, response_sha256: sha256Hex(response.trim()) }, ip }, tx);
  });
}

export async function closeClarification(org: Organisation, e: Election, staffId: string, clarificationId: string, ip: string | null) {
  await sql.begin(async (tx) => {
    const [c] = await tx<Clarification[]>`update clarifications set state = 'closed', closed_by = ${staffId}, closed_at = now()
      where id = ${clarificationId} and organisation_id = ${org.id} and state in ('open','answered') returning *`;
    if (!c) throw new ScreeningError("That clarification is already closed.");
    await audit({ organisationId: org.id, electionId: e.id, actorType: "staff", actorId: staffId, action: "screening.clarification_closed",
      targetType: "nomination_form", targetId: c.nomination_form_id, detail: { clarification_id: c.id, answered: !!c.responded_at }, ip }, tx);
  });
}

// ── Candidate lists ───────────────────────────────────────────────────────────

export type ListEntry = { position: string; serial_no: string; candidate: string; membership_no: string; branch: string | null; sponsor?: string; cosponsor?: string };

export async function listEntries(orgId: string, e: Election, kind: "provisional" | "final"): Promise<ListEntry[]> {
  const rows = await sql<{ position: string; sort_order: number; serial_no: string; data: Record<string, unknown>; member_id: string }[]>`
    select p.title as position, p.sort_order, f.serial_no, coalesce(f.locked_data, f.draft_data) as data, f.member_id
    from nomination_forms f join positions p on p.id = f.position_id
    where f.organisation_id = ${orgId} and f.election_id = ${e.id} and f.state = 'submitted' and f.screening_outcome = 'eligible'
    order by p.sort_order, f.serial_no`;
  const out: ListEntry[] = [];
  for (const r of rows) {
    const m = await memberById(r.member_id);
    const entry: ListEntry = { position: r.position, serial_no: r.serial_no, candidate: fullName(m), membership_no: m.membership_no, branch: m.branch };
    if (kind === "final") {
      const name = async (no: unknown) => {
        const [s] = await sql<MemberLite[]>`select ${MEMBER_COLS} from members where organisation_id = ${orgId} and upper(replace(membership_no, ' ', '')) = ${normaliseNo(no)}`;
        return s ? `${fullName(s)} (${s.membership_no})` : String(no ?? "");
      };
      entry.sponsor = await name(r.data.sponsor_membership_no);
      entry.cosponsor = await name(r.data.cosponsor_membership_no);
    }
    out.push(entry);
  }
  return out.sort((a, b) => a.position.localeCompare(b.position) || a.candidate.split(" ").at(-1)!.localeCompare(b.candidate.split(" ").at(-1)!));
}

export function listBody(e: Election, kind: "provisional" | "final", entries: ListEntry[], committee: string) {
  const byPos = new Map<string, ListEntry[]>();
  for (const x of entries) byPos.set(x.position, [...(byPos.get(x.position) ?? []), x]);
  const intro = kind === "provisional"
    ? `The Electoral Committee has screened the nominations received for the ${e.title.replace(/^By-Election into the Office of the /i, "")} by-election. The following candidates are provisionally cleared to contest.\n\nClaims and counter-claims on the screening exercise must be sent to the Electoral Committee by email only, within the period stated in the timetable.`
    : `The Electoral Committee publishes the final list of candidates and their sponsors for the ${e.title.replace(/^By-Election into the Office of the /i, "")} by-election.`;
  const parts = [intro];
  if (!entries.length) parts.push("No candidate has been cleared.");
  for (const [pos, list] of byPos) {
    parts.push(`## ${pos}`);
    parts.push(kind === "final"
      ? ["| Candidate | Membership no. | Sponsor | Co-sponsor |", "| --- | --- | --- | --- |", ...list.map((x) => `| ${x.candidate} | ${x.membership_no} | ${x.sponsor} | ${x.cosponsor} |`)].join("\n")
      : ["| Candidate | Membership no. | Branch |", "| --- | --- | --- |", ...list.map((x) => `| ${x.candidate} | ${x.membership_no} | ${x.branch ?? "–"} |`)].join("\n"));
  }
  parts.push(`Signed: ${committee}`);
  return parts.join("\n\n");
}

/** Creates the list as a notice. It is published through the usual approval step; the owner publishes directly. */
export async function prepareList(org: Organisation, e: Election, staffId: string, kind: "provisional" | "final", owner: boolean, ip: string | null) {
  const entries = await listEntries(org.id, e, kind);
  if (!entries.length) throw new ScreeningError("No nomination has an approved eligible decision yet.");
  const hash = sha256Hex(stableJson(entries));
  const [{ v }] = await sql<{ v: number }[]>`select coalesce(max(version), 0) + 1 as v from candidate_lists where election_id = ${e.id} and kind = ${kind}`;
  const [prev] = await sql<{ notice_id: string | null }[]>`select l.notice_id from candidate_lists l join notices n on n.id = l.notice_id
    where l.election_id = ${e.id} and l.kind = ${kind} and n.state = 'published' order by l.version desc limit 1`;
  const signers = [org.contacts.chairman, org.contacts.secretary].filter(Boolean).join("; ") || "Electoral Committee";
  const title = `${kind === "provisional" ? "Provisional" : "Final"} list of candidates${v > 1 ? ` (revision ${v - 1})` : ""}`;
  const n = await createNotice(org.id, e.id, staffId, { kind: "notice", title, body: listBody(e, kind, entries, signers), publishAt: null, pinned: true, supersedesId: prev?.notice_id ?? null }, ip);
  await sql.begin(async (tx) => {
    await tx`insert into candidate_lists (organisation_id, election_id, kind, version, entries, entries_sha256, notice_id, created_by)
      values (${org.id}, ${e.id}, ${kind}, ${v}, ${tx.json(entries as never)}, ${hash}, ${n.id}, ${staffId})`;
    await audit({ organisationId: org.id, electionId: e.id, actorType: "staff", actorId: staffId, action: `list.${kind}_prepared`, targetType: "notice", targetId: n.id,
      detail: { version: v, entries: entries.length, entries_sha256: hash }, ip }, tx);
  });
  if (owner) await publishDirect(org.id, staffId, n.id, ip, true);
  else await submitForApproval(org.id, staffId, n.id, ip);
  return { noticeId: n.id, version: v, published: owner };
}

export async function lists(electionId: string) {
  return sql<{ id: string; kind: string; version: number; entries: ListEntry[]; entries_sha256: string; notice_id: string; notice_state: string; created_at: Date }[]>`
    select l.*, n.state as notice_state from candidate_lists l join notices n on n.id = l.notice_id where l.election_id = ${electionId} order by l.created_at desc`;
}

/** Staff screening queue. */
export async function screeningRows(orgId: string, electionId: string) {
  return sql<{ id: string; serial_no: string; candidate: string; membership_no: string; position: string; channel: string; submitted_at: Date | null;
    outcome: string | null; review_state: string | null; recommendation: string | null; open_clarifications: number; answered_clarifications: number }[]>`
    select f.id, f.serial_no, concat_ws(' ', m.title, nullif(m.first_name, '-'), m.last_name) as candidate, m.membership_no, p.title as position, f.channel, f.submitted_at,
      f.screening_outcome as outcome, r.state as review_state, r.recommendation,
      (select count(*)::int from clarifications c where c.nomination_form_id = f.id and c.state = 'open') as open_clarifications,
      (select count(*)::int from clarifications c where c.nomination_form_id = f.id and c.state = 'answered') as answered_clarifications
    from nomination_forms f join members m on m.id = f.member_id join positions p on p.id = f.position_id
    left join screening_reviews r on r.nomination_form_id = f.id and r.state in ('recommended','approved')
    where f.organisation_id = ${orgId} and f.election_id = ${electionId} and f.state = 'submitted'
    order by f.submitted_at`;
}

/** Committee adds a document that arrived by email to a nomination recorded from email. */
export async function addEmailedDocument(org: Organisation, e: Election, staffId: string, formId: string, kind: string, buf: Buffer, ip: string | null) {
  const f = await formById(org.id, formId);
  if (!f || f.channel !== "email") throw new ScreeningError("Documents can be added here only to nominations received by email.");
  const spec = fileSpecs(e, "download_upload").find((x) => x.key === kind);
  if (!spec) throw new ScreeningError("Choose which document this is.");
  if (buf.length > 4 * 1024 * 1024) throw new ScreeningError("The file is larger than 4 MB.");
  const s = await putPrivate(org.id, "nomination-files", buf);
  await sql.begin(async (tx) => {
    await tx`update nomination_files set superseded_at = now() where nomination_form_id = ${f.id} and kind = ${kind} and superseded_at is null`;
    const [row] = await tx<{ id: string }[]>`insert into nomination_files (organisation_id, nomination_form_id, kind, storage_key, sha256, mime, size_bytes)
      values (${org.id}, ${f.id}, ${kind}, ${s.key}, ${s.sha256}, ${s.mime}, ${s.size}) returning id`;
    await audit({ organisationId: org.id, electionId: e.id, actorType: "staff", actorId: staffId, action: "nomination.emailed_document_added",
      targetType: "nomination_form", targetId: f.id, detail: { kind, file_id: row.id, sha256: s.sha256 }, ip }, tx);
  });
}
