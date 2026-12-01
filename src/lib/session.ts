import { sql, type Tx } from "./db";
import { randomToken, sha256Hex } from "./crypto";

export type SubjectType = "member" | "staff";

export const SESSION_TTL_HOURS: Record<SubjectType, number> = { member: 12, staff: 8 };
export const SESSION_IDLE_MINUTES: Record<SubjectType, number> = { member: 60, staff: 30 };
export const COOKIE_NAME: Record<SubjectType, string> = { member: "mp_member", staff: "mp_staff" };

export async function createSession(
  orgId: string, subjectType: SubjectType, subjectId: string, ip: string | null, userAgent: string | null, tx: Tx = sql,
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomToken(32);
  const [row] = await tx<{ expires_at: Date }[]>`
    insert into sessions (organisation_id, subject_type, subject_id, token_hash, expires_at, ip, user_agent)
    values (${orgId}, ${subjectType}, ${subjectId}, ${sha256Hex(token)},
            now() + make_interval(hours => ${SESSION_TTL_HOURS[subjectType]}), ${ip}, ${userAgent?.slice(0, 300) ?? null})
    returning expires_at`;
  return { token, expiresAt: row.expires_at };
}

/** Returns the subject id if the token is valid for this org and subject type; refreshes idle timer. */
export async function lookupSession(orgId: string, subjectType: SubjectType, token: string | undefined, tx: Tx = sql) {
  if (!token) return null;
  const [s] = await tx<{ id: string; subject_id: string }[]>`
    update sessions set last_seen_at = now()
    where token_hash = ${sha256Hex(token)} and organisation_id = ${orgId} and subject_type = ${subjectType}
      and revoked_at is null and expires_at > now()
      and last_seen_at > now() - make_interval(mins => ${SESSION_IDLE_MINUTES[subjectType]})
    returning id, subject_id`;
  return s ?? null;
}

export async function revokeSession(token: string | undefined, tx: Tx = sql) {
  if (!token) return;
  await tx`update sessions set revoked_at = now() where token_hash = ${sha256Hex(token)} and revoked_at is null`;
}
