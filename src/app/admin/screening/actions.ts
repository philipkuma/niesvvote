"use server";
import { redirect } from "next/navigation";
import { sql } from "@/lib/db";
import { audit } from "@/lib/audit";
import { clientIp, getOrg, isOwner, requireStaff } from "@/lib/request";
import { currentElection } from "@/lib/elections";
import { NominationError } from "@/lib/nominations";
import { UploadError } from "@/lib/storage";
import {
  addEmailedDocument, askClarification, checklist, closeClarification, decide, prepareList, recommend, recordEmailNomination, reopenScreening, ScreeningError,
} from "@/lib/screening";
import { addCaseFile, CaseError, decideRuling, logCase, proposeRuling, withdrawCase } from "@/lib/cases";
import { wallClock } from "@/lib/time";

const ROLES = {
  view: ["reviewer", "returning_officer", "auditor"],
  recommend: ["reviewer"],
  approve: ["returning_officer"],
  lists: ["returning_officer"],
  cases: ["reviewer", "returning_officer"],
  rule: ["returning_officer"],
  record: ["reviewer"],
  offices: [] as string[],
};

async function ctx(...roles: string[]) {
  const org = await getOrg();
  const u = await requireStaff("election_admin", ...roles);
  const e = await currentElection(org.id);
  if (!e) redirect("/admin");
  return { org, u, e, ip: await clientIp(), owner: isOwner(u) };
}

async function run(back: string, fn: () => Promise<unknown>, ok: string) {
  try { await fn(); } catch (err) {
    if (err instanceof ScreeningError || err instanceof CaseError || err instanceof NominationError || err instanceof UploadError)
      redirect(`${back}${back.includes("?") ? "&" : "?"}e=${encodeURIComponent(err.message)}`);
    throw err;
  }
  redirect(`${back}${back.includes("?") ? "&" : "?"}ok=${ok}`);
}

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "");

export async function recommendAction(fd: FormData) {
  const { org, u, e, ip } = await ctx(...ROLES.recommend);
  const id = s(fd, "form_id");
  const list: Record<string, { result: string; note?: string }> = {};
  for (const item of checklist(e)) list[item.key] = { result: s(fd, `r_${item.key}`), note: s(fd, `n_${item.key}`) };
  await run(`/admin/nominations/${id}`, () => recommend(org, e, u.id, id, { checklist: list, recommendation: s(fd, "recommendation"), reason: s(fd, "reason") }, ip), "recommended");
}

export async function decideAction(fd: FormData) {
  const { org, u, e, ip, owner } = await ctx(...ROLES.approve);
  const id = s(fd, "form_id");
  const approve = s(fd, "decision") === "approve";
  await run(`/admin/nominations/${id}`, () => decide(org, e, u.id, s(fd, "review_id"), approve, s(fd, "note"), owner, ip), approve ? "approved" : "returned");
}

export async function reopenAction(fd: FormData) {
  const { org, u, e, ip } = await ctx(...ROLES.approve);
  const id = s(fd, "form_id");
  await run(`/admin/nominations/${id}`, () => reopenScreening(org, e, u.id, id, s(fd, "reason"), ip), "reopened");
}

export async function askAction(fd: FormData) {
  const { org, u, e, ip } = await ctx(...ROLES.recommend);
  const id = s(fd, "form_id");
  await run(`/admin/nominations/${id}`, () => askClarification(org, e, u.id, id, s(fd, "question"), wallClock(s(fd, "respond_by"), org.time_zone), ip), "asked");
}

export async function closeClarificationAction(fd: FormData) {
  const { org, u, e, ip } = await ctx(...ROLES.recommend);
  await run(`/admin/nominations/${s(fd, "form_id")}`, () => closeClarification(org, e, u.id, s(fd, "clarification_id"), ip), "closed");
}

export async function prepareListAction(fd: FormData) {
  const { org, u, e, ip, owner } = await ctx(...ROLES.lists);
  const kind = s(fd, "kind") === "final" ? "final" : "provisional";
  await run("/admin/screening", () => prepareList(org, e, u.id, kind, owner, ip), owner ? `${kind}_published` : `${kind}_pending`);
}

export async function recordEmailAction(fd: FormData) {
  const { org, u, e, ip } = await ctx(...ROLES.record);
  const files: Array<{ kind: string; buf: Buffer }> = [];
  for (const [k, v] of fd.entries()) {
    if (k.startsWith("file_") && v instanceof File && v.size > 0) files.push({ kind: k.slice(5), buf: Buffer.from(await v.arrayBuffer()) });
  }
  let id = "";
  try {
    ({ id } = await recordEmailNomination(org, e, u.id, {
      memberNo: s(fd, "member_no"), positionId: s(fd, "position_id"), receivedAt: wallClock(s(fd, "received_at"), org.time_zone),
      sponsorNo: s(fd, "sponsor_no"), cosponsorNo: s(fd, "cosponsor_no"), agentNo: s(fd, "agent_no"), files, acknowledgeProblems: fd.get("ack") === "on",
    }, ip));
  } catch (err) {
    if (err instanceof NominationError || err instanceof UploadError) redirect(`/admin/nominations/record?e=${encodeURIComponent(err.message)}`);
    throw err;
  }
  redirect(`/admin/nominations/${id}?ok=recorded`);
}

export async function logCaseAction(fd: FormData) {
  const { org, u, e, ip } = await ctx(...ROLES.cases);
  let id = "";
  try {
    ({ id } = await logCase(org, e, u.id, {
      kind: s(fd, "kind"), receivedVia: s(fd, "received_via"), receivedAt: wallClock(s(fd, "received_at"), org.time_zone), claimantName: s(fd, "claimant_name"),
      claimantNo: s(fd, "claimant_no"), claimantContact: s(fd, "claimant_contact"), nominationFormId: s(fd, "nomination_form_id"),
      relatedCaseId: s(fd, "related_case_id"), subject: s(fd, "subject"), summary: s(fd, "summary"),
    }, ip));
    const file = fd.get("file");
    if (file instanceof File && file.size > 0) await addCaseFile(org.id, e.id, u.id, id, s(fd, "file_label") || "Email received", Buffer.from(await file.arrayBuffer()), ip);
  } catch (err) {
    if (err instanceof CaseError || err instanceof UploadError) redirect(id ? `/admin/cases/${id}?e=${encodeURIComponent(err.message)}` : `/admin/cases/new?e=${encodeURIComponent(err.message)}`);
    throw err;
  }
  redirect(`/admin/cases/${id}?ok=logged`);
}

export async function caseFileAction(fd: FormData) {
  const { org, u, e, ip } = await ctx(...ROLES.cases);
  const id = s(fd, "case_id");
  const file = fd.get("file");
  if (!(file instanceof File) || file.size === 0) redirect(`/admin/cases/${id}?e=${encodeURIComponent("Choose a file.")}`);
  await run(`/admin/cases/${id}`, async () => addCaseFile(org.id, e.id, u.id, id, s(fd, "label"), Buffer.from(await file.arrayBuffer()), ip), "file");
}

export async function proposeRulingAction(fd: FormData) {
  const { org, u, e, ip } = await ctx(...ROLES.rule);
  const id = s(fd, "case_id");
  await run(`/admin/cases/${id}`, () => proposeRuling(org.id, e.id, u.id, id, s(fd, "outcome"), s(fd, "ruling"), ip), "proposed");
}

export async function decideRulingAction(fd: FormData) {
  const { org, u, e, ip, owner } = await ctx(...ROLES.rule);
  const id = s(fd, "case_id");
  const approve = s(fd, "decision") === "approve";
  await run(`/admin/cases/${id}`, () => decideRuling(org.id, e.id, u.id, id, approve, s(fd, "note"), owner, ip), approve ? "ruled" : "returned");
}

export async function withdrawCaseAction(fd: FormData) {
  const { org, u, e, ip } = await ctx(...ROLES.cases);
  const id = s(fd, "case_id");
  await run(`/admin/cases/${id}`, () => withdrawCase(org.id, e.id, u.id, id, s(fd, "reason"), ip), "withdrawn");
}

export async function addOfficeAction(fd: FormData) {
  const { org, u, e, ip } = await ctx();
  const title = s(fd, "title").trim();
  const opens = wallClock(s(fd, "opens"), org.time_zone);
  const closes = wallClock(s(fd, "closes"), org.time_zone);
  const back = "/admin/offices";
  if (!title) redirect(`${back}?e=${encodeURIComponent("Enter the title of the office.")}`);
  if (Number.isNaN(opens.getTime()) || Number.isNaN(closes.getTime()) || closes <= opens)
    redirect(`${back}?e=${encodeURIComponent("Enter when nominations open and close; closing must be after opening.")}`);
  await sql.begin(async (tx) => {
    const [p] = await tx<{ id: string }[]>`
      insert into positions (organisation_id, election_id, title, description, seats, sort_order, is_consequential, nomination_opens_at, nomination_closes_at, added_in_version)
      values (${org.id}, ${e.id}, ${title.slice(0, 200)}, ${s(fd, "description").trim().slice(0, 1000) || null}, 1,
        (select coalesce(max(sort_order), 0) + 1 from positions where election_id = ${e.id}), true, ${opens}, ${closes},
        (select coalesce(max(added_in_version), 1) + 1 from positions where election_id = ${e.id}))
      returning id`;
    await audit({ organisationId: org.id, electionId: e.id, actorType: "staff", actorId: u.id, action: "election.office_added", targetType: "position", targetId: p.id,
      detail: { title, opens: opens.toISOString(), closes: closes.toISOString(), consequential: true }, ip }, tx);
  });
  redirect(`${back}?ok=added`);
}

export async function toggleOfficeAction(fd: FormData) {
  const { org, u, e, ip } = await ctx();
  const id = s(fd, "position_id");
  const open = s(fd, "open") === "true";
  await sql.begin(async (tx) => {
    const [p] = await tx`update positions set is_open_for_nomination = ${open} where id = ${id} and election_id = ${e.id} returning id`;
    if (p) await audit({ organisationId: org.id, electionId: e.id, actorType: "staff", actorId: u.id, action: open ? "election.office_opened" : "election.office_closed",
      targetType: "position", targetId: id, ip }, tx);
  });
  redirect("/admin/offices?ok=updated");
}

export async function addEmailedDocumentAction(fd: FormData) {
  const { org, u, e, ip } = await ctx(...ROLES.record);
  const id = s(fd, "form_id");
  const file = fd.get("file");
  if (!(file instanceof File) || file.size === 0) redirect(`/admin/nominations/${id}?e=${encodeURIComponent("Choose a file.")}`);
  await run(`/admin/nominations/${id}`, async () => addEmailedDocument(org, e, u.id, id, s(fd, "kind"), Buffer.from(await file.arrayBuffer()), ip), "document");
}
