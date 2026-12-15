"use server";
import { redirect } from "next/navigation";
import { clientIp, getOrg, requireMember, userAgent } from "@/lib/request";
import { decideEndorsement, NOMINATION_FILE_MB, saveParties, sendForConfirmation, takeBack, uploadNominationFile } from "@/lib/submission";
import { answerClarification, withdrawNomination } from "@/lib/screening";
import { currentElection } from "@/lib/elections";
import { formForMember, issueForm, NominationError, saveDraft, submitFeeProof } from "@/lib/nominations";
import { putPrivate, UploadError } from "@/lib/storage";

export async function requestForm(formData: FormData) {
  const org = await getOrg();
  const member = await requireMember();
  const e = await currentElection(org.id);
  if (!e) redirect("/portal");
  const positionId = String(formData.get("position_id") ?? "");
  const mode = String(formData.get("mode") ?? "") as "online" | "download_upload";
  let id: string;
  try {
    id = (await issueForm(org, e, member, positionId, mode, await clientIp())).id;
  } catch (err) {
    if (err instanceof NominationError) redirect(`/portal?e=${err.code}`);
    throw err;
  }
  redirect(`/portal/nominations/${id}`);
}

export async function uploadFeeProof(formData: FormData) {
  const org = await getOrg();
  const member = await requireMember();
  const e = await currentElection(org.id);
  const formId = String(formData.get("form_id") ?? "");
  const form = await formForMember(org.id, member.id, formId);
  if (!e || !form) redirect("/portal");
  const back = `/portal/nominations/${form.id}`;
  const file = formData.get("proof");
  if (!(file instanceof File) || file.size === 0) redirect(`${back}?e=no_file`);
  try {
    const stored = await putPrivate(org.id, "fee-proofs", Buffer.from(await file.arrayBuffer()));
    await submitFeeProof(org, e, member, form, {
      payerName: String(formData.get("payer_name") ?? ""),
      bankReference: String(formData.get("bank_reference") ?? ""),
      paidOn: String(formData.get("paid_on") ?? ""),
      proof: stored,
    }, await clientIp());
  } catch (err) {
    if (err instanceof NominationError) redirect(`${back}?e=${err.code}`);
    if (err instanceof UploadError) redirect(`${back}?e=${err.code}`);
    throw err;
  }
  redirect(`${back}?ok=fee`);
}

export async function saveOnlineDraft(formData: FormData) {
  const org = await getOrg();
  const member = await requireMember();
  const e = await currentElection(org.id);
  const formId = String(formData.get("form_id") ?? "");
  const form = await formForMember(org.id, member.id, formId);
  if (!e || !form) redirect("/portal");
  const back = `/portal/nominations/${form.id}/edit`;
  const input: Record<string, string> = {};
  for (const [k, v] of formData.entries()) if (typeof v === "string") input[k] = v;
  try {
    await saveDraft(org.id, e, member, form, input, await clientIp());
  } catch (err) {
    if (err instanceof NominationError) redirect(`${back}?e=${err.code}`);
    throw err;
  }
  redirect(`/portal/nominations/${form.id}?ok=saved`);
}

// ---- R1: documents, submission and sponsor confirmation ----

async function ownForm(formData: FormData) {
  const org = await getOrg();
  const member = await requireMember();
  const e = await currentElection(org.id);
  const form = await formForMember(org.id, member.id, String(formData.get("form_id") ?? ""));
  if (!e || !form || form.election_id !== e.id) redirect("/portal");
  return { org, member, e, form, back: `/portal/nominations/${form.id}` };
}

async function attempt(back: string, fn: () => Promise<unknown>, ok: string, hash = "") {
  try { await fn(); } catch (err) {
    if (err instanceof NominationError || err instanceof UploadError) redirect(`${back}?e=${err.code}${hash}`);
    throw err;
  }
  redirect(`${back}?ok=${ok}${hash}`);
}

export async function uploadNominationDoc(formData: FormData) {
  const { org, member, e, form, back } = await ownForm(formData);
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) redirect(`${back}?e=no_doc#documents`);
  await attempt(`${back}`, async () => uploadNominationFile(org, e, member, form, String(formData.get("kind") ?? ""),
    Buffer.from(await file.arrayBuffer()), await clientIp()), "uploaded", "#documents");
}

export async function saveNominationParties(formData: FormData) {
  const { org, member, e, form, back } = await ownForm(formData);
  const input: Record<string, string> = {};
  for (const [k, v] of formData.entries()) if (typeof v === "string") input[k] = v;
  await attempt(back, async () => saveParties(org.id, e, member, form, input, await clientIp()), "parties");
}

export async function submitNomination(formData: FormData) {
  const { org, member, e, form, back } = await ownForm(formData);
  if (formData.get("declare") !== "on") redirect(`${back}?e=declare`);
  await attempt(back, async () => sendForConfirmation(org, e, member, form, await clientIp()), "sent");
}

export async function takeBackNomination(formData: FormData) {
  const { org, member, e, form, back } = await ownForm(formData);
  await attempt(back, async () => takeBack(org, e, member, form, await clientIp()), "taken_back");
}

export async function decideSponsorship(formData: FormData) {
  const org = await getOrg();
  const member = await requireMember();
  const e = await currentElection(org.id);
  if (!e) redirect("/portal");
  const id = String(formData.get("id") ?? "");
  const confirm = formData.get("decision") === "confirm";
  const back = `/portal/sponsorships/${id}`;
  if (confirm && formData.get("declare") !== "on") redirect(`${back}?e=declare`);
  try {
    await decideEndorsement(org, e, member, id, confirm, String(formData.get("reason") ?? ""), await clientIp(), await userAgent());
  } catch (err) {
    if (err instanceof NominationError) redirect(`${back}?e=${err.code}`);
    throw err;
  }
  redirect(`${back}?ok=${confirm ? "confirmed" : "declined"}`);
}

// ---- R2: withdrawal and clarification ----

export async function withdrawMyNomination(formData: FormData) {
  const { org, member, e, form, back } = await ownForm(formData);
  if (String(formData.get("confirm") ?? "").trim().toUpperCase() !== "WITHDRAW") redirect(`${back}?e=withdraw_confirm#withdraw`);
  await attempt(back, async () => withdrawNomination(org, e, member, form, String(formData.get("reason") ?? ""), await clientIp()), "withdrawn");
}

export async function answerMyClarification(formData: FormData) {
  const { org, member, e, back } = await ownForm(formData);
  const file = formData.get("file");
  const buf = file instanceof File && file.size > 0 ? Buffer.from(await file.arrayBuffer()) : null;
  if (buf && buf.length > NOMINATION_FILE_MB * 1024 * 1024) redirect(`${back}?e=upload_big`);
  await attempt(back, async () => answerClarification(org, e, member, String(formData.get("clarification_id") ?? ""), String(formData.get("response") ?? ""), buf, await clientIp()), "answered");
}
