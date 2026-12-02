"use server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { sql } from "@/lib/db";
import { audit } from "@/lib/audit";
import { requestOtp, verifyOtp } from "@/lib/otp";
import { createSession, revokeSession } from "@/lib/session";
import { clearSessionCookie, clientIp, getOrg, readSessionToken, safeNext, setSessionCookie, userAgent } from "@/lib/request";

const OTP_COOKIE = "mp_otp";
const NEXT_COOKIE = "mp_next";
const LOOKUP_FAILS_PER_IP = 20;

export async function startMemberLogin(formData: FormData) {
  const org = await getOrg();
  const ip = await clientIp();
  const membershipNo = String(formData.get("membership_no") ?? "").trim().toUpperCase().slice(0, 40);
  const surname = String(formData.get("surname") ?? "").trim().slice(0, 80);
  if (!membershipNo || !surname) redirect("/login?e=missing");

  if (ip) {
    const [{ n }] = await sql<{ n: number }[]>`
      select count(*)::int as n from audit_events
      where action = 'auth.lookup_failed' and ip = ${ip}::inet and occurred_at > now() - interval '15 minutes'`;
    if (n >= LOOKUP_FAILS_PER_IP) redirect("/login?e=slow");
  }

  const [m] = await sql<{ id: string; email: string | null; phone: string | null; first_name: string }[]>`
    select id, email, phone, first_name from members
    where organisation_id = ${org.id} and upper(membership_no) = ${membershipNo}
      and lower(last_name) = lower(${surname}) and status = 'active'`;
  if (!m) {
    await audit({ organisationId: org.id, actorType: "system", action: "auth.lookup_failed", ip, detail: { membership_no: membershipNo } });
    redirect("/login?e=nomatch");
  }

  const r = await requestOtp(org, { type: "member", id: m.id, email: m.email, phone: m.phone, displayName: m.first_name }, ip);
  if (!r.ok) redirect(`/login?e=${r.reason}`);
  const jar = await cookies();
  jar.set(OTP_COOKIE, r.challengeId, {
    httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/login", maxAge: 600,
  });
  const next = safeNext(String(formData.get("next") ?? ""));
  if (next) jar.set(NEXT_COOKIE, next, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/login", maxAge: 600 });
  else jar.delete(NEXT_COOKIE);
  redirect(`/login/verify?to=${encodeURIComponent(r.destinationHint)}&c=${r.channel}`);
}

export async function verifyMemberLogin(formData: FormData) {
  const org = await getOrg();
  const ip = await clientIp();
  const jar = await cookies();
  const challengeId = jar.get(OTP_COOKIE)?.value;
  if (!challengeId) redirect("/login?e=expired");
  const code = String(formData.get("code") ?? "");
  const r = await verifyOtp(org.id, challengeId, code, ip);
  if (!r.ok) {
    if (r.reason === "invalid") redirect(`/login/verify?e=invalid&to=${encodeURIComponent(String(formData.get("to") ?? ""))}`);
    jar.delete(OTP_COOKIE);
    redirect(`/login?e=${r.reason}`);
  }
  if (r.subjectType !== "member") redirect("/login?e=invalid");
  const s = await createSession(org.id, "member", r.subjectId, ip, await userAgent());
  await audit({ organisationId: org.id, actorType: "member", actorId: r.subjectId, action: "auth.session.created", ip });
  const next = safeNext(jar.get(NEXT_COOKIE)?.value);
  jar.delete(OTP_COOKIE);
  jar.delete(NEXT_COOKIE);
  await setSessionCookie("member", s.token, s.expiresAt);
  redirect(next ?? "/portal");
}

export async function memberLogout() {
  await revokeSession(await readSessionToken("member"));
  await clearSessionCookie("member");
  redirect("/");
}

/** Sends a fresh code for the sign-in already in progress, without re-entering details. */
export async function resendMemberCode(formData: FormData) {
  const org = await getOrg();
  const ip = await clientIp();
  const jar = await cookies();
  const challengeId = jar.get(OTP_COOKIE)?.value;
  if (!challengeId || !/^[0-9a-f-]{36}$/i.test(challengeId)) redirect("/login?e=expired");
  const [c] = await sql<{ subject_id: string }[]>`
    select subject_id from otp_challenges
    where id = ${challengeId} and organisation_id = ${org.id} and subject_type = 'member' and purpose = 'login'`;
  if (!c) redirect("/login?e=expired");
  const [m] = await sql<{ id: string; email: string | null; phone: string | null; first_name: string }[]>`
    select id, email, phone, first_name from members where id = ${c.subject_id} and organisation_id = ${org.id} and status = 'active'`;
  if (!m) redirect("/login?e=invalid");
  const to = String(formData.get("to") ?? "").slice(0, 80);
  const r = await requestOtp(org, { type: "member", id: m.id, email: m.email, phone: m.phone, displayName: m.first_name }, ip);
  if (!r.ok) redirect(`/login/verify?e=${r.reason}&to=${encodeURIComponent(to)}`);
  jar.set(OTP_COOKIE, r.challengeId, {
    httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/login", maxAge: 600,
  });
  redirect(`/login/verify?to=${encodeURIComponent(r.destinationHint)}&c=${r.channel}&resent=1`);
}
