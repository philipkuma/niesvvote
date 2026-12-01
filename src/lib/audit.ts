import { sql, type Tx } from "./db";

export type AuditInput = {
  organisationId: string | null;
  electionId?: string | null;
  actorType: "member" | "staff" | "system" | "platform";
  actorId?: string | null;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  reason?: string | null;
  detail?: Record<string, unknown>;
  ip?: string | null;
};

// Keys that must never reach the audit log.
const FORBIDDEN = /(^|_)(otp|code|password|token|secret|choice|selection)s?($|_)/i;

function scrub(detail: Record<string, unknown> = {}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(detail)) {
    if (FORBIDDEN.test(k)) continue;
    out[k] = v;
  }
  return out;
}

export async function audit(e: AuditInput, tx: Tx = sql): Promise<void> {
  await tx`
    insert into audit_events (organisation_id, election_id, actor_type, actor_id, action, target_type, target_id, reason, detail, ip)
    values (${e.organisationId}, ${e.electionId ?? null}, ${e.actorType}, ${e.actorId ?? null}, ${e.action},
            ${e.targetType ?? null}, ${e.targetId ?? null}, ${e.reason ?? null}, ${sql.json(scrub(e.detail) as never)},
            ${e.ip ?? null})`;
}

/** Recomputes the hash chain. Returns the first broken sequence number, or null if intact. */
export async function verifyAuditChain(tx: Tx = sql): Promise<{ ok: boolean; checked: number; brokenAt: number | null }> {
  const rows = await tx<{ seq: string; ok: boolean; link_ok: boolean }[]>`
    select seq,
      hash = encode(digest(
        prev_hash || '|' || id::text || '|' || coalesce(organisation_id::text,'') || '|' ||
        actor_type || '|' || coalesce(actor_id::text,'') || '|' || action || '|' ||
        coalesce(target_type,'') || '|' || coalesce(target_id::text,'') || '|' ||
        coalesce(reason,'') || '|' || detail::text || '|' ||
        to_char(occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'), 'sha256'), 'hex') as ok,
      prev_hash = coalesce(lag(hash) over (order by seq), 'GENESIS') as link_ok
    from audit_events order by seq`;
  for (const r of rows) {
    if (!r.ok || !r.link_ok) return { ok: false, checked: rows.length, brokenAt: Number(r.seq) };
  }
  return { ok: true, checked: rows.length, brokenAt: null };
}
