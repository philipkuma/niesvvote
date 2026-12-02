// Request-scoped helpers for server components and server actions.
import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { sql } from "./db";
import { resolveOrgByHost, type Organisation } from "./tenant";
import { COOKIE_NAME, lookupSession, type SubjectType } from "./session";

export const getOrg = cache(async (): Promise<Organisation> => {
  const h = await headers();
  const org = await resolveOrgByHost(h.get("x-forwarded-host") ?? h.get("host"));
  if (!org) notFound();
  return org;
});

export async function clientIp(): Promise<string | null> {
  const h = await headers();
  // Trust X-Forwarded-For only when the deployment says a proxy sets it.
  const raw = process.env.TRUST_PROXY === "1" ? h.get("x-forwarded-for")?.split(",")[0]?.trim() : h.get("x-real-ip");
  return raw && /^[0-9a-f.:]+$/i.test(raw) ? raw : null;
}

export async function userAgent(): Promise<string | null> {
  return (await headers()).get("user-agent");
}

export async function setSessionCookie(type: SubjectType, token: string, expires: Date) {
  (await cookies()).set(COOKIE_NAME[type], token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires,
  });
}

export async function clearSessionCookie(type: SubjectType) {
  (await cookies()).delete(COOKIE_NAME[type]);
}

export async function readSessionToken(type: SubjectType) {
  return (await cookies()).get(COOKIE_NAME[type])?.value;
}

export type Member = {
  id: string; organisation_id: string; membership_no: string; title: string | null;
  first_name: string; last_name: string; other_names: string | null; email: string | null; phone: string | null;
  grade: string | null; branch: string | null; is_financial: boolean; financial_as_of: Date | null; status: string;
};

export const currentMember = cache(async (): Promise<Member | null> => {
  const org = await getOrg();
  const s = await lookupSession(org.id, "member", await readSessionToken("member"));
  if (!s) return null;
  const [m] = await sql<Member[]>`select * from members where id = ${s.subject_id} and organisation_id = ${org.id} and status = 'active'`;
  return m ?? null;
});

/** Only same-site member pages may be used as a return path after sign-in. */
export function safeNext(next: string | null | undefined): string | null {
  return next && /^\/portal(\/[A-Za-z0-9/_-]*)?$/.test(next) ? next : null;
}

export async function requireMember(next?: string): Promise<Member> {
  const m = await currentMember();
  if (!m) {
    const hadSession = !!(await readSessionToken("member"));
    const q = new URLSearchParams();
    if (hadSession) q.set("e", "session");
    if (safeNext(next)) q.set("next", next!);
    redirect(`/login${q.size ? `?${q}` : ""}`);
  }
  return m;
}

export type Staff = { id: string; organisation_id: string; email: string; full_name: string; roles: string[]; password_changed_at: Date | null };

export const currentStaff = cache(async (): Promise<Staff | null> => {
  const org = await getOrg();
  const s = await lookupSession(org.id, "staff", await readSessionToken("staff"));
  if (!s) return null;
  const [u] = await sql<Staff[]>`
    select id, organisation_id, email, full_name, roles, password_changed_at from staff_users
    where id = ${s.subject_id} and organisation_id = ${org.id} and is_active`;
  return u ?? null;
});

export async function requireStaff(...anyOf: string[]): Promise<Staff> {
  const u = await currentStaff();
  if (!u) redirect("/admin/login");
  if (anyOf.length && !u.roles.includes("org_owner") && !anyOf.some((r) => u.roles.includes(r))) {
    redirect("/admin?denied=1");
  }
  return u;
}

export function hasRole(u: Staff, ...anyOf: string[]) {
  return u.roles.includes("org_owner") || anyOf.some((r) => u.roles.includes(r));
}

/** The organisation owner is exempt from second-person approval steps. Their actions are audited as owner overrides. */
export function isOwner(u: Staff) {
  return u.roles.includes("org_owner");
}
