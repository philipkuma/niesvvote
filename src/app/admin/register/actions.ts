"use server";
import { redirect } from "next/navigation";
import { clientIp, getOrg, isOwner, requireStaff } from "@/lib/request";
import { currentElection } from "@/lib/elections";
import { decideException, decideFreeze, proposeFreeze, RegisterError, requestException, reviewSharedGroup, updateRegisterSettings } from "@/lib/register";
import { wallClock } from "@/lib/time";

async function ctx(...roles: string[]) {
  const org = await getOrg();
  const u = await requireStaff("election_admin", ...roles);
  const e = await currentElection(org.id);
  if (!e) redirect("/admin");
  return { org, u, e, ip: await clientIp(), owner: isOwner(u) };
}

async function run(fn: () => Promise<unknown>, ok: string, anchor = "") {
  try { await fn(); } catch (err) {
    if (err instanceof RegisterError) redirect(`/admin/register?e=${encodeURIComponent(err.message)}${anchor}`);
    throw err;
  }
  redirect(`/admin/register?ok=${ok}${anchor}`);
}
const s = (fd: FormData, k: string) => String(fd.get(k) ?? "");

export async function saveSettingsAction(fd: FormData) {
  const { org, u, e, ip } = await ctx();
  const raw = s(fd, "cutoff");
  await run(() => updateRegisterSettings(org, e, u.id, raw ? wallClock(raw, org.time_zone) : null, s(fd, "publication"), ip), "settings");
}

export async function reviewSharedAction(fd: FormData) {
  const { org, u, e, ip } = await ctx("register_officer");
  await run(() => reviewSharedGroup(org, e, u.id, s(fd, "kind"), s(fd, "hash"), s(fd, "note"), ip), "reviewed", "#shared");
}

export async function proposeFreezeAction() {
  const { org, u, e, ip } = await ctx("register_officer");
  await run(() => proposeFreeze(org, e, u.id, ip), "proposed");
}

export async function decideFreezeAction(fd: FormData) {
  const { org, u, e, ip, owner } = await ctx("returning_officer");
  const approve = s(fd, "decision") === "approve";
  await run(() => decideFreeze(org, e, u.id, s(fd, "register_id"), approve, s(fd, "note"), owner, ip), approve ? "frozen" : "rejected");
}

export async function requestExceptionAction(fd: FormData) {
  const { org, u, e, ip } = await ctx("register_officer");
  await run(() => requestException(org, e, u.id, s(fd, "membership_no"), s(fd, "action"), s(fd, "reason"), ip), "exception", "#exceptions");
}

export async function decideExceptionAction(fd: FormData) {
  const { org, u, e, ip, owner } = await ctx("returning_officer");
  const approve = s(fd, "decision") === "approve";
  await run(() => decideException(org, e, u.id, s(fd, "exception_id"), approve, s(fd, "note"), owner, ip), approve ? "exception_approved" : "exception_rejected", "#exceptions");
}
