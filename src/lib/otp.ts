import { sql, type Tx } from "./db";
import { hashOtp, maskEmail, maskPhone, numericCode, safeEqualHex } from "./crypto";
import { sendEmail, sendSms } from "./notify";
import { audit } from "./audit";
import type { Organisation } from "./tenant";

export const OTP_TTL_MINUTES = 10;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_PER_SUBJECT_WINDOW = { minutes: 15, max: 3 };
export const OTP_PER_IP_WINDOW = { minutes: 15, max: 20 };

type Subject = { type: "member" | "staff"; id: string; email: string | null; phone: string | null; displayName: string };

export type OtpRequestResult =
  | { ok: true; challengeId: string; destinationHint: string; channel: "email" | "sms" }
  | { ok: false; reason: "rate_limited" | "no_channel" | "delivery_failed" };

function pickChannel(org: Organisation, s: Subject, forStaff: boolean): "email" | "sms" | null {
  if (forStaff) return s.email ? "email" : null; // staff second factor is always email
  const pref = org.otp_channel;
  const order: Array<"email" | "sms"> =
    pref === "sms" ? ["sms"] : pref === "email" ? ["email"] : pref === "sms_then_email" ? ["sms", "email"] : ["email", "sms"];
  for (const c of order) {
    if (c === "email" && s.email) return "email";
    if (c === "sms" && s.phone) return "sms";
  }
  return null;
}

export type OtpPurpose = "login" | "password_reset";

export async function requestOtp(org: Organisation, s: Subject, ip: string | null, tx: Tx = sql, purpose: OtpPurpose = "login"): Promise<OtpRequestResult> {
  const [{ n: perSubject }] = await tx<{ n: number }[]>`
    select count(*)::int as n from otp_challenges
    where subject_type = ${s.type} and subject_id = ${s.id}
      and created_at > now() - make_interval(mins => ${OTP_PER_SUBJECT_WINDOW.minutes})`;
  const [{ n: perIp }] = ip
    ? await tx<{ n: number }[]>`
        select count(*)::int as n from otp_challenges
        where request_ip = ${ip}::inet and created_at > now() - make_interval(mins => ${OTP_PER_IP_WINDOW.minutes})`
    : [{ n: 0 }];
  if (perSubject >= OTP_PER_SUBJECT_WINDOW.max || perIp >= OTP_PER_IP_WINDOW.max) {
    await audit({ organisationId: org.id, actorType: s.type, actorId: s.id, action: "auth.otp.rate_limited", ip }, tx);
    return { ok: false, reason: "rate_limited" };
  }

  const channel = pickChannel(org, s, s.type === "staff");
  if (!channel) return { ok: false, reason: "no_channel" };
  const destination = channel === "email" ? s.email! : s.phone!;
  const hint = channel === "email" ? maskEmail(destination) : maskPhone(destination);

  const code = numericCode(6);
  const [row] = await tx<{ id: string }[]>`
    insert into otp_challenges (organisation_id, subject_type, subject_id, purpose, channel, destination_hint, code_hash, expires_at, request_ip, max_attempts)
    values (${org.id}, ${s.type}, ${s.id}, ${purpose}, ${channel}, ${hint}, 'pending', now() + make_interval(mins => ${OTP_TTL_MINUTES}), ${ip}, ${OTP_MAX_ATTEMPTS})
    returning id`;
  await tx`update otp_challenges set code_hash = ${hashOtp(row.id, code)} where id = ${row.id}`;

  const what = purpose === "password_reset" ? "password reset code" : "one-time code";
  const text =
    `${org.short_name} election portal: your ${what} is ${code}. It expires in ${OTP_TTL_MINUTES} minutes. ` +
    `Do not share this code with anyone, including officials or candidates.`;
  const result =
    channel === "email"
      ? await sendEmail({ to: destination, subject: `${org.short_name} election portal ${purpose === "password_reset" ? "password reset" : "sign-in"} code`, text, fromName: `${org.short_name} Electoral Committee`, fromAddress: org.email_from })
      : await sendSms({ to: destination, text });

  await tx`update otp_challenges set delivery_status = ${result.status}, provider_ref = ${result.providerRef ?? null} where id = ${row.id}`;
  await audit(
    { organisationId: org.id, actorType: s.type, actorId: s.id, action: "auth.otp.requested", targetType: "otp_challenge", targetId: row.id,
      detail: { purpose, channel, delivery: result.status, provider_error: result.error }, ip },
    tx,
  );
  if (result.status === "failed") return { ok: false, reason: "delivery_failed" };
  return { ok: true, challengeId: row.id, destinationHint: hint, channel };
}

export type OtpVerifyResult =
  | { ok: true; subjectType: "member" | "staff"; subjectId: string }
  | { ok: false; reason: "invalid" | "expired" | "locked" };

export async function verifyOtp(orgId: string, challengeId: string, code: string, ip: string | null, purpose: OtpPurpose = "login"): Promise<OtpVerifyResult> {
  if (!/^[0-9a-f-]{36}$/i.test(challengeId)) return { ok: false, reason: "invalid" };
  return sql.begin(async (t) => {
    const [c] = await t<{
      id: string; subject_type: "member" | "staff"; subject_id: string; code_hash: string;
      attempts: number; max_attempts: number; expired: boolean; consumed_at: Date | null;
    }[]>`
      select id, subject_type, subject_id, code_hash, attempts, max_attempts, expires_at < now() as expired, consumed_at
      from otp_challenges where id = ${challengeId} and organisation_id = ${orgId} and purpose = ${purpose} for update`;
    if (!c || c.consumed_at) return { ok: false, reason: "invalid" } as const;
    if (c.attempts >= c.max_attempts) return { ok: false, reason: "locked" } as const;
    if (c.expired) return { ok: false, reason: "expired" } as const;

    const clean = code.replace(/\s/g, "");
    const match = /^\d{6}$/.test(clean) && safeEqualHex(c.code_hash, hashOtp(c.id, clean));
    if (!match) {
      await t`update otp_challenges set attempts = attempts + 1 where id = ${c.id}`;
      await audit({ organisationId: orgId, actorType: c.subject_type, actorId: c.subject_id, action: "auth.otp.failed",
        targetType: "otp_challenge", targetId: c.id, detail: { attempt: c.attempts + 1 }, ip }, t);
      return { ok: false, reason: c.attempts + 1 >= c.max_attempts ? "locked" : "invalid" } as const;
    }
    await t`update otp_challenges set consumed_at = now(), attempts = attempts + 1 where id = ${c.id}`;
    await audit({ organisationId: orgId, actorType: c.subject_type, actorId: c.subject_id, action: "auth.otp.verified",
      targetType: "otp_challenge", targetId: c.id, ip }, t);
    return { ok: true, subjectType: c.subject_type, subjectId: c.subject_id } as const;
  });
}
