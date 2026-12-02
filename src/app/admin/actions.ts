"use server";
import bcrypt from "bcryptjs";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { sql } from "@/lib/db";
import { audit } from "@/lib/audit";
import { requestOtp, verifyOtp } from "@/lib/otp";
import { createSession, revokeSession } from "@/lib/session";
import { clearSessionCookie, clientIp, getOrg, isOwner, readSessionToken, requireStaff, setSessionCookie, userAgent } from "@/lib/request";
import { approveAndPublish, createNotice, NoticeError, publishDirect, returnToDraft, submitForApproval, updateDraft, withdraw } from "@/lib/notices";
import { decideFee, NominationError } from "@/lib/nominations";
import { currentElection } from "@/lib/elections";

const STAFF_OTP_COOKIE = "mp_staff_otp";
// A real bcrypt hash used to keep timing equal when the email is unknown.
const DUMMY_HASH = "$2b$12$KhkpYB1lpNbyiCEmT09y4OrHXH809Dg2A5/8KvpQaNTz6p3En28tW";

export async function staffLogin(formData: FormData) {
  const org = await getOrg();
  const ip = await clientIp();
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");
  const [u] = await sql<{ id: string; email: string; full_name: string; password_hash: string }[]>`
    select id, email, full_name, password_hash from staff_users where organisation_id = ${org.id} and lower(email) = ${email} and is_active`;
  const ok = await bcrypt.compare(password, u?.password_hash ?? DUMMY_HASH);
  if (!u || !ok) {
    await audit({ organisationId: org.id, actorType: "system", action: "admin.login_failed", ip, detail: { email } });
    redirect("/admin/login?e=bad");
  }
  const r = await requestOtp(org, { type: "staff", id: u.id, email: u.email, phone: null, displayName: u.full_name }, ip);
  if (!r.ok) redirect(`/admin/login?e=${r.reason}`);
  (await cookies()).set(STAFF_OTP_COOKIE, r.challengeId, {
    httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", path: "/admin", maxAge: 600,
  });
  redirect("/admin/verify");
}

export async function staffVerify(formData: FormData) {
  const org = await getOrg();
  const ip = await clientIp();
  const jar = await cookies();
  const challengeId = jar.get(STAFF_OTP_COOKIE)?.value;
  if (!challengeId) redirect("/admin/login?e=expired");
  const r = await verifyOtp(org.id, challengeId, String(formData.get("code") ?? ""), ip);
  if (!r.ok) {
    if (r.reason === "invalid") redirect("/admin/verify?e=invalid");
    jar.delete(STAFF_OTP_COOKIE);
    redirect(`/admin/login?e=${r.reason}`);
  }
  if (r.subjectType !== "staff") redirect("/admin/login?e=bad");
  const s = await createSession(org.id, "staff", r.subjectId, ip, await userAgent());
  await audit({ organisationId: org.id, actorType: "staff", actorId: r.subjectId, action: "admin.session.created", ip });
  jar.delete(STAFF_OTP_COOKIE);
  await setSessionCookie("staff", s.token, s.expiresAt);
  redirect("/admin");
}

export async function staffLogout() {
  await revokeSession(await readSessionToken("staff"));
  await clearSessionCookie("staff");
  redirect("/admin/login");
}

// ── Notices ──
function noticeInput(fd: FormData) {
  const publishAt = String(fd.get("publish_at") ?? "").trim();
  return {
    title: String(fd.get("title") ?? ""),
    body: String(fd.get("body") ?? "").slice(0, 50000),
    // datetime-local is entered in the organisation's local time (WAT, no DST)
    publishAt: publishAt ? `${publishAt}:00+01:00` : null,
    pinned: fd.get("pinned") === "on",
  };
}

async function noticeAction(fn: () => Promise<unknown>, back: string, ok: string) {
  try { await fn(); } catch (err) {
    if (err instanceof NoticeError) redirect(`${back}${back.includes("?") ? "&" : "?"}e=${encodeURIComponent(err.message)}`);
    throw err;
  }
  redirect(`/admin/notices?ok=${ok}`);
}

export async function newNotice(fd: FormData) {
  const org = await getOrg();
  const u = await requireStaff("content_editor", "election_admin");
  const e = await currentElection(org.id);
  const kind = String(fd.get("kind") ?? "notice") as "notice" | "guideline" | "faq";
  const supersedesId = String(fd.get("supersedes_id") ?? "") || null;
  await noticeAction(async () => createNotice(org.id, e?.id ?? null, u.id, { kind, supersedesId, ...noticeInput(fd) }, await clientIp()), "/admin/notices/new", "created");
}

export async function editNotice(fd: FormData) {
  const org = await getOrg();
  const u = await requireStaff("content_editor", "election_admin");
  const id = String(fd.get("id"));
  await noticeAction(async () => updateDraft(org.id, u.id, id, noticeInput(fd), await clientIp()), `/admin/notices/${id}`, "saved");
}

export async function noticeTransition(fd: FormData) {
  const org = await getOrg();
  const id = String(fd.get("id"));
  const op = String(fd.get("op"));
  const reason = String(fd.get("reason") ?? "");
  const ip = await clientIp();
  if (op === "publish") {
    const u = await requireStaff("content_editor", "election_admin");
    await noticeAction(() => publishDirect(org.id, u.id, id, ip, isOwner(u)), `/admin/notices/${id}`, "published");
  } else if (op === "submit") {
    const u = await requireStaff("content_editor", "election_admin");
    await noticeAction(() => submitForApproval(org.id, u.id, id, ip), `/admin/notices/${id}`, "submitted");
  } else if (op === "approve") {
    const u = await requireStaff("content_approver");
    await noticeAction(() => approveAndPublish(org.id, u.id, id, ip, isOwner(u)), `/admin/notices/${id}`, "published");
  } else if (op === "return") {
    const u = await requireStaff("content_approver");
    await noticeAction(() => returnToDraft(org.id, u.id, id, reason, ip), `/admin/notices/${id}`, "returned");
  } else if (op === "withdraw") {
    const u = await requireStaff("content_approver", "content_editor", "election_admin");
    await noticeAction(() => withdraw(org.id, u.id, id, reason, ip), `/admin/notices/${id}`, "withdrawn");
  }
}

// ── Fees ──
export async function feeDecision(fd: FormData) {
  const org = await getOrg();
  const u = await requireStaff("fee_verifier");
  const id = String(fd.get("id"));
  const decision = String(fd.get("decision")) === "verified" ? "verified" : "rejected";
  try {
    await decideFee(org.id, u.id, id, decision, String(fd.get("note") ?? ""), await clientIp());
  } catch (err) {
    if (err instanceof NominationError) redirect(`/admin/fees?e=${encodeURIComponent(err.message)}`);
    throw err;
  }
  redirect(`/admin/fees?ok=${decision}`);
}

export async function changePassword(fd: FormData) {
  const org = await getOrg();
  const u = await requireStaff();
  const current = String(fd.get("current") ?? "");
  const next = String(fd.get("next") ?? "");
  if (next.length < 12) redirect("/admin/password?e=short");
  if (next !== String(fd.get("confirm") ?? "")) redirect("/admin/password?e=mismatch");
  if (next === current) redirect("/admin/password?e=same");
  const [row] = await sql<{ password_hash: string }[]>`select password_hash from staff_users where id = ${u.id} and organisation_id = ${org.id}`;
  if (!row || !(await bcrypt.compare(current, row.password_hash))) redirect("/admin/password?e=current");
  const token = await readSessionToken("staff");
  const { sha256Hex } = await import("@/lib/crypto");
  await sql.begin(async (tx) => {
    await tx`update staff_users set password_hash = ${await bcrypt.hash(next, 12)}, password_changed_at = now() where id = ${u.id}`;
    await tx`update sessions set revoked_at = now() where subject_type = 'staff' and subject_id = ${u.id} and revoked_at is null
             and token_hash <> ${token ? sha256Hex(token) : ""}`;
    await audit({ organisationId: org.id, actorType: "staff", actorId: u.id, action: "staff.password_changed", ip: await clientIp() }, tx);
  });
  redirect("/admin/password?ok=1");
}

// ── Set or reset a password with a code sent to the staff member's own email ──
const RESET_COOKIE = "mp_staff_reset";

export async function startPasswordReset(fd: FormData) {
  const org = await getOrg();
  const ip = await clientIp();
  const email = String(fd.get("email") ?? "").trim().toLowerCase().slice(0, 200);
  const [u] = await sql<{ id: string; email: string; full_name: string }[]>`
    select id, email, full_name from staff_users where organisation_id = ${org.id} and lower(email) = ${email} and is_active`;
  if (u) {
    const r = await requestOtp(org, { type: "staff", id: u.id, email: u.email, phone: null, displayName: u.full_name }, ip, sql, "password_reset");
    if (r.ok) {
      (await cookies()).set(RESET_COOKIE, r.challengeId, {
        httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", path: "/admin", maxAge: 600,
      });
    } else if (r.reason === "rate_limited") redirect("/admin/reset?e=rate_limited");
  } else {
    await audit({ organisationId: org.id, actorType: "system", action: "admin.reset_unknown_email", ip, detail: { email } });
  }
  // Same response whether or not the address has an account.
  redirect("/admin/reset/verify");
}

export async function completePasswordReset(fd: FormData) {
  const org = await getOrg();
  const ip = await clientIp();
  const jar = await cookies();
  const challengeId = jar.get(RESET_COOKIE)?.value;
  const next = String(fd.get("next") ?? "");
  if (next.length < 12) redirect("/admin/reset/verify?e=short");
  if (next !== String(fd.get("confirm") ?? "")) redirect("/admin/reset/verify?e=mismatch");
  if (!challengeId) redirect("/admin/reset?e=expired");
  const r = await verifyOtp(org.id, challengeId, String(fd.get("code") ?? ""), ip, "password_reset");
  if (!r.ok) {
    if (r.reason === "invalid") redirect("/admin/reset/verify?e=invalid");
    jar.delete(RESET_COOKIE);
    redirect(`/admin/reset?e=${r.reason}`);
  }
  if (r.subjectType !== "staff") redirect("/admin/reset?e=expired");
  await sql.begin(async (tx) => {
    await tx`update staff_users set password_hash = ${await bcrypt.hash(next, 12)}, password_changed_at = now()
             where id = ${r.subjectId} and organisation_id = ${org.id}`;
    await tx`update sessions set revoked_at = now() where subject_type = 'staff' and subject_id = ${r.subjectId} and revoked_at is null`;
    await audit({ organisationId: org.id, actorType: "staff", actorId: r.subjectId, action: "staff.password_reset", ip }, tx);
  });
  jar.delete(RESET_COOKIE);
  redirect("/admin/login?ok=reset");
}
