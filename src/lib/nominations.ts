import { sql, type Tx } from "./db";
import { audit } from "./audit";
import { draftingCloses, issuanceWindow, phases, positions, type Election, type FormSection, type Position } from "./elections";
import type { Organisation } from "./tenant";

export type MemberLite = {
  id: string; membership_no: string; first_name: string; last_name: string; other_names: string | null; title: string | null;
  email: string | null; phone: string | null; grade: string | null; branch: string | null; is_financial: boolean; status: string;
};

export type NominationForm = {
  id: string; election_id: string; position_id: string; member_id: string; serial_no: string;
  mode: "online" | "download_upload"; state: "awaiting_fee" | "issued" | "draft" | "awaiting_sponsors" | "submitted" | "withdrawn" | "void";
  draft_data: Record<string, unknown>; issued_at: Date | null; downloaded_count: number; created_at: Date; updated_at: Date;
  sent_for_confirmation_at?: Date | null; submitted_at?: Date | null; locked_data?: Record<string, unknown> | null; submission_hash?: string | null;
  channel?: "portal" | "email"; withdrawn_at?: Date | null; withdrawal_reason?: string | null; screening_outcome?: "eligible" | "ineligible" | null; screened_at?: Date | null;
};

export type FeePayment = {
  id: string; state: "pending" | "verified" | "rejected"; amount_kobo: string; payer_name: string; bank_reference: string;
  paid_on: Date; decision_note: string | null; created_at: Date; decided_at: Date | null;
};

export class NominationError extends Error {
  constructor(public code: string, message: string) { super(message); }
}

/** Reasons a member cannot obtain a form. Empty array means eligible for issuance. */
export function candidateIssuanceBlocks(e: Election, m: MemberLite): string[] {
  const out: string[] = [];
  if (m.status !== "active") out.push("Your membership record is not active.");
  if (e.candidate_eligibility.must_be_financial && !m.is_financial)
    out.push("Your membership record does not show you as a professional financial member.");
  const grades = e.candidate_eligibility.grades ?? [];
  if (grades.length && !grades.some((g) => g.toLowerCase() === (m.grade ?? "").toLowerCase()))
    out.push(`This office is open to members of grade: ${grades.join(", ")}. Your record shows: ${m.grade ?? "not recorded"}.`);
  return out;
}

export function allowedModes(e: Election): Array<"online" | "download_upload"> {
  return e.nomination_mode === "both" ? ["online", "download_upload"] : [e.nomination_mode];
}

async function nextSerial(tx: Tx, org: Organisation, e: Election): Promise<string> {
  const [r] = await tx<{ v: number }[]>`
    insert into serial_counters (election_id, next_value) values (${e.id}, 2)
    on conflict (election_id) do update set next_value = serial_counters.next_value + 1
    returning next_value - 1 as v`;
  const year = e.slug.match(/20\d\d/)?.[0] ?? new Date().getFullYear().toString();
  return `${org.short_name}-${year}-${String(r.v).padStart(4, "0")}`;
}

export async function issueForm(
  org: Organisation, e: Election, member: MemberLite, positionId: string, mode: "online" | "download_upload",
  ip: string | null, now = new Date(),
): Promise<NominationForm> {
  if (!allowedModes(e).includes(mode)) throw new NominationError("mode", "That nomination method is not available for this election.");
  const blocks = candidateIssuanceBlocks(e, member);
  if (blocks.length) throw new NominationError("ineligible", blocks.join(" "));

  const [pos] = (await positions(org.id, e.id)).filter((p) => p.id === positionId);
  if (!pos || !pos.is_open_for_nomination) throw new NominationError("position", "Nominations are not open for that office.");
  const w = issuanceWindow(pos, await phases(org.id, e.id, now));
  if (!w.opens || !w.closes || now < w.opens || now > w.closes)
    throw new NominationError("window", "Nomination forms can only be obtained during the issuance period shown in the timetable.");

  return sql.begin(async (tx) => {
    const [existing] = await tx<NominationForm[]>`
      select * from nomination_forms where election_id = ${e.id} and position_id = ${positionId} and member_id = ${member.id} for update`;
    if (existing) {
      if (existing.mode !== mode && (existing.state === "awaiting_fee" || existing.state === "issued")) {
        const [u] = await tx<NominationForm[]>`update nomination_forms set mode = ${mode}, updated_at = now() where id = ${existing.id} returning *`;
        await audit({ organisationId: org.id, electionId: e.id, actorType: "member", actorId: member.id, action: "nomination.mode_changed",
          targetType: "nomination_form", targetId: existing.id, detail: { from: existing.mode, to: mode }, ip }, tx);
        return u;
      }
      return existing;
    }
    const feeFirst = e.fee.required && (e.fee.gate ?? "before_issuance") === "before_issuance";
    const serial = await nextSerial(tx, org, e);
    const [f] = await tx<NominationForm[]>`
      insert into nomination_forms (organisation_id, election_id, position_id, member_id, serial_no, mode, state, issued_at)
      values (${org.id}, ${e.id}, ${positionId}, ${member.id}, ${serial}, ${mode},
              ${feeFirst ? "awaiting_fee" : "issued"}, ${feeFirst ? null : now})
      returning *`;
    await audit({ organisationId: org.id, electionId: e.id, actorType: "member", actorId: member.id,
      action: feeFirst ? "nomination.requested_awaiting_fee" : "nomination.issued",
      targetType: "nomination_form", targetId: f.id, detail: { serial_no: serial, mode, position_id: positionId }, ip }, tx);
    return f;
  });
}

export async function formForMember(orgId: string, memberId: string, formId: string): Promise<NominationForm | null> {
  const [f] = await sql<NominationForm[]>`
    select * from nomination_forms where id = ${formId} and organisation_id = ${orgId} and member_id = ${memberId}`;
  return f ?? null;
}

export async function formsForMember(orgId: string, memberId: string) {
  return sql<(NominationForm & { position_title: string })[]>`
    select f.*, p.title as position_title from nomination_forms f join positions p on p.id = f.position_id
    where f.organisation_id = ${orgId} and f.member_id = ${memberId} order by f.created_at`;
}

export async function feePaymentsForForm(orgId: string, formId: string) {
  return sql<FeePayment[]>`
    select id, state, amount_kobo, payer_name, bank_reference, paid_on, decision_note, created_at, decided_at
    from fee_payments where organisation_id = ${orgId} and nomination_form_id = ${formId} order by created_at desc`;
}

export async function submitFeeProof(
  org: Organisation, e: Election, member: MemberLite, form: NominationForm,
  input: { payerName: string; bankReference: string; paidOn: string; proof: { key: string; sha256: string; mime: string } },
  ip: string | null,
) {
  if (!e.fee.required) throw new NominationError("fee", "No fee is required for this election.");
  if (form.member_id !== member.id) throw new NominationError("forbidden", "Not your form.");
  if (form.state === "withdrawn" || form.state === "void") throw new NominationError("state", "This form is no longer active.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.paidOn)) throw new NominationError("input", "Enter the payment date.");
  if (!input.payerName.trim() || !input.bankReference.trim()) throw new NominationError("input", "Enter the payer name and bank reference.");
  return sql.begin(async (tx) => {
    const [open] = await tx`select id from fee_payments where nomination_form_id = ${form.id} and state in ('pending','verified')`;
    if (open) throw new NominationError("duplicate", "A payment for this form is already awaiting verification or verified.");
    const [p] = await tx<{ id: string }[]>`
      insert into fee_payments (organisation_id, election_id, nomination_form_id, member_id, amount_kobo, payer_name, bank_reference,
                                paid_on, proof_storage_key, proof_sha256, proof_mime)
      values (${org.id}, ${e.id}, ${form.id}, ${member.id}, ${e.fee.amount_kobo ?? 0}, ${input.payerName.trim().slice(0, 200)},
              ${input.bankReference.trim().slice(0, 100)}, ${input.paidOn}, ${input.proof.key}, ${input.proof.sha256}, ${input.proof.mime})
      returning id`;
    await audit({ organisationId: org.id, electionId: e.id, actorType: "member", actorId: member.id, action: "fee.proof_submitted",
      targetType: "fee_payment", targetId: p.id, detail: { nomination_form_id: form.id, proof_sha256: input.proof.sha256 }, ip }, tx);
    return p;
  });
}

export async function decideFee(
  orgId: string, staffId: string, paymentId: string, decision: "verified" | "rejected", note: string, ip: string | null,
) {
  if (decision === "rejected" && !note.trim()) throw new NominationError("input", "Give a reason for rejecting the payment.");
  return sql.begin(async (tx) => {
    const [p] = await tx<{ id: string; state: string; nomination_form_id: string; election_id: string; member_id: string }[]>`
      select id, state, nomination_form_id, election_id, member_id from fee_payments
      where id = ${paymentId} and organisation_id = ${orgId} for update`;
    if (!p) throw new NominationError("missing", "Payment not found.");
    if (p.state !== "pending") throw new NominationError("state", "This payment has already been decided.");
    await tx`update fee_payments set state = ${decision}, decision_note = ${note.trim() || null}, decided_by = ${staffId}, decided_at = now()
             where id = ${p.id}`;
    if (decision === "verified") {
      await tx`update nomination_forms set state = 'issued', issued_at = coalesce(issued_at, now()), updated_at = now()
               where id = ${p.nomination_form_id} and state = 'awaiting_fee'`;
    }
    await audit({ organisationId: orgId, electionId: p.election_id, actorType: "staff", actorId: staffId,
      action: decision === "verified" ? "fee.verified" : "fee.rejected", targetType: "fee_payment", targetId: p.id,
      reason: note.trim() || null, detail: { nomination_form_id: p.nomination_form_id, member_id: p.member_id }, ip }, tx);
  });
}

export function canEditOnline(form: NominationForm, pos: Position, ph: Awaited<ReturnType<typeof phases>>, now = new Date()) {
  const closes = draftingCloses(pos, ph);
  return form.mode === "online" && (form.state === "issued" || form.state === "draft") && (!closes || now <= closes);
}

/** Saves a draft. Only keys defined in the form schema are kept; read-only fields are ignored. */
export async function saveDraft(
  orgId: string, e: Election, member: MemberLite, form: NominationForm, input: Record<string, string>, ip: string | null,
) {
  const clean: Record<string, string | boolean> = {};
  for (const s of e.nomination_form.sections as FormSection[]) {
    for (const f of s.fields) {
      if (f.readonly) continue;
      if (f.type === "checkbox") { clean[f.key] = input[f.key] === "on"; continue; }
      const v = (input[f.key] ?? "").toString().slice(0, f.type === "textarea" ? 4000 : 300);
      if (f.type === "select" && v && !(f.options ?? []).includes(v)) continue;
      clean[f.key] = v;
    }
  }
  await sql.begin(async (tx) => {
    const [u] = await tx`
      update nomination_forms set draft_data = ${tx.json(clean)}, state = 'draft', updated_at = now()
      where id = ${form.id} and organisation_id = ${orgId} and member_id = ${member.id} and state in ('issued','draft')
      returning id`;
    if (!u) throw new NominationError("state", "This form can no longer be edited.");
    await audit({ organisationId: orgId, electionId: e.id, actorType: "member", actorId: member.id, action: "nomination.draft_saved",
      targetType: "nomination_form", targetId: form.id, ip }, tx);
  });
}

/** Missing required fields, for the completeness indicator. Submission rules come in R1. */
export function missingRequired(e: Election, data: Record<string, unknown>, member: MemberLite): string[] {
  const out: string[] = [];
  for (const s of e.nomination_form.sections) for (const f of s.fields) {
    if (!f.required) continue;
    const v = f.prefill && data[f.key] === undefined ? prefillValue(f.prefill, member) : data[f.key];
    if (f.type === "checkbox" ? v !== true : !String(v ?? "").trim()) out.push(`${s.title} – ${f.label}`);
  }
  return out;
}

export function prefillValue(path: string, m: MemberLite): string {
  switch (path) {
    case "member.full_name": return [m.title, m.first_name, m.other_names, m.last_name].filter(Boolean).join(" ");
    case "member.full_name_surname_first": return [m.last_name.toUpperCase(), m.first_name, m.other_names].filter((x) => x && x !== "-").join(" ");
    case "member.membership_no": return m.membership_no;
    case "member.grade": return m.grade ?? "";
    case "member.branch": return m.branch ?? "";
    case "member.phone": return m.phone ?? "";
    case "member.email": return m.email ?? "";
    default: return "";
  }
}
