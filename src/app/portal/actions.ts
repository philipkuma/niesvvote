"use server";
import { redirect } from "next/navigation";
import { clientIp, getOrg, requireMember } from "@/lib/request";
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
