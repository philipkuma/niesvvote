"use server";
import { redirect } from "next/navigation";
import { clientIp, getOrg, isOwner, requireStaff } from "@/lib/request";
import { BroadcastError, createBroadcast, sendTest, startBroadcast, updateBroadcast } from "@/lib/broadcasts";

const ROLES = ["election_admin", "content_editor"];

async function run(id: string, fn: () => Promise<unknown>, ok: string) {
  try { await fn(); } catch (err) {
    if (err instanceof BroadcastError) redirect(`/admin/announcements/${id}?e=${encodeURIComponent(err.message)}`);
    throw err;
  }
  redirect(`/admin/announcements/${id}?ok=${ok}`);
}

export async function newAnnouncement(fd: FormData) {
  const org = await getOrg();
  const u = await requireStaff(...ROLES);
  let id: string;
  try {
    ({ id } = await createBroadcast(org.id, u.id, String(fd.get("subject") ?? ""), String(fd.get("body") ?? ""), await clientIp(), fd.get("audience") === "voters" ? "voters" : "members"));
  } catch (err) {
    if (err instanceof BroadcastError) redirect(`/admin/announcements/new?e=${encodeURIComponent(err.message)}`);
    throw err;
  }
  redirect(`/admin/announcements/${id}`);
}

export async function saveAnnouncement(fd: FormData) {
  const org = await getOrg();
  const u = await requireStaff(...ROLES);
  const id = String(fd.get("id") ?? "");
  await run(id, () => updateBroadcast(org.id, u.id, id, String(fd.get("subject") ?? ""), String(fd.get("body") ?? ""), null), "saved");
}

export async function testAnnouncement(fd: FormData) {
  const org = await getOrg();
  const u = await requireStaff(...ROLES);
  const id = String(fd.get("id") ?? "");
  await run(id, async () => sendTest(org, u.id, u.email, id, await clientIp()), "tested");
}

export async function startAnnouncement(fd: FormData) {
  const org = await getOrg();
  const u = await requireStaff(...ROLES);
  const id = String(fd.get("id") ?? "");
  const n = Number(String(fd.get("confirm") ?? "").replace(/[,\s]/g, ""));
  await run(id, async () => startBroadcast(org.id, u.id, id, isOwner(u), n, await clientIp()), "started");
}
