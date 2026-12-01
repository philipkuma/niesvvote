import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { devOutbox } from "@/lib/notify";
import { requestOtp, verifyOtp } from "@/lib/otp";
import { createSession, lookupSession, revokeSession } from "@/lib/session";
import { makeMember, makeOrg, niesv } from "./helpers";

function lastCode() {
  const msg = devOutbox[devOutbox.length - 1];
  return msg.text.match(/\b(\d{6})\b/)![1];
}

describe("member OTP sign-in", () => {
  beforeEach(() => { devOutbox.length = 0; });

  it("sends a code to the member's email and accepts it exactly once", async () => {
    const { org } = await niesv();
    const m = await makeMember(org.id);
    const r = await requestOtp(org, { type: "member", id: m.id, email: m.email, phone: null, displayName: "Ada" }, "10.0.0.1");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.destinationHint).toMatch(/^m\*\*\*@e\*\*\*\.org$/);
    expect(devOutbox[0].to).toBe(m.email);
    const code = lastCode();

    const [stored] = await sql`select code_hash from otp_challenges where id = ${r.challengeId}`;
    expect(stored.code_hash).not.toContain(code);

    expect(await verifyOtp(org.id, r.challengeId, code, null)).toMatchObject({ ok: true, subjectId: m.id });
    expect(await verifyOtp(org.id, r.challengeId, code, null)).toMatchObject({ ok: false, reason: "invalid" });
  });

  it("locks after five wrong codes, even if the right code follows", async () => {
    const { org } = await niesv();
    const m = await makeMember(org.id);
    const r = await requestOtp(org, { type: "member", id: m.id, email: m.email, phone: null, displayName: "Ada" }, null);
    if (!r.ok) throw new Error("expected ok");
    const code = lastCode();
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 4; i++) expect((await verifyOtp(org.id, r.challengeId, wrong, null)).ok).toBe(false);
    expect(await verifyOtp(org.id, r.challengeId, wrong, null)).toMatchObject({ reason: "locked" });
    expect(await verifyOtp(org.id, r.challengeId, code, null)).toMatchObject({ ok: false, reason: "locked" });
  });

  it("rejects expired codes", async () => {
    const { org } = await niesv();
    const m = await makeMember(org.id);
    const r = await requestOtp(org, { type: "member", id: m.id, email: m.email, phone: null, displayName: "Ada" }, null);
    if (!r.ok) throw new Error("expected ok");
    await sql`update otp_challenges set expires_at = now() - interval '1 second' where id = ${r.challengeId}`;
    expect(await verifyOtp(org.id, r.challengeId, lastCode(), null)).toMatchObject({ ok: false, reason: "expired" });
  });

  it("rate-limits to three codes per member per 15 minutes", async () => {
    const { org } = await niesv();
    const m = await makeMember(org.id);
    const s = { type: "member" as const, id: m.id, email: m.email, phone: null, displayName: "Ada" };
    for (let i = 0; i < 3; i++) expect((await requestOtp(org, s, null)).ok).toBe(true);
    expect(await requestOtp(org, s, null)).toMatchObject({ ok: false, reason: "rate_limited" });
  });

  it("uses SMS when the organisation prefers it and falls back to email when no phone exists", async () => {
    const { org } = await niesv();
    const smsOrg = { ...org, otp_channel: "sms_then_email" as const };
    const withPhone = await makeMember(org.id, { phone: "+2348031234567" });
    const r1 = await requestOtp(smsOrg, { type: "member", id: withPhone.id, email: withPhone.email, phone: withPhone.phone, displayName: "A" }, null);
    expect(r1).toMatchObject({ ok: true, channel: "sms", destinationHint: "***4567" });
    const noPhone = await makeMember(org.id);
    const r2 = await requestOtp(smsOrg, { type: "member", id: noPhone.id, email: noPhone.email, phone: null, displayName: "A" }, null);
    expect(r2).toMatchObject({ ok: true, channel: "email" });
  });

  it("reports when a member has no contact channel", async () => {
    const { org } = await niesv();
    const m = await makeMember(org.id, { email: null });
    expect(await requestOtp(org, { type: "member", id: m.id, email: null, phone: null, displayName: "A" }, null))
      .toMatchObject({ ok: false, reason: "no_channel" });
  });

  it("does not let one organisation verify another organisation's challenge", async () => {
    const { org } = await niesv();
    const other = await makeOrg(`iso${Date.now()}`);
    const m = await makeMember(org.id);
    const r = await requestOtp(org, { type: "member", id: m.id, email: m.email, phone: null, displayName: "A" }, null);
    if (!r.ok) throw new Error("expected ok");
    expect(await verifyOtp(other.id, r.challengeId, lastCode(), null)).toMatchObject({ ok: false, reason: "invalid" });
  });

  it("never writes the code into the audit log", async () => {
    const { org } = await niesv();
    const m = await makeMember(org.id);
    const r = await requestOtp(org, { type: "member", id: m.id, email: m.email, phone: null, displayName: "A" }, null);
    if (!r.ok) throw new Error("expected ok");
    const code = lastCode();
    await verifyOtp(org.id, r.challengeId, code, null);
    const rows = await sql`select detail::text as d from audit_events where actor_id = ${m.id}`;
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row.d).not.toContain(code);
  });
});

describe("sessions", () => {
  it("are scoped to organisation and subject type, and can be revoked", async () => {
    const { org } = await niesv();
    const other = await makeOrg(`ses${Date.now()}`);
    const m = await makeMember(org.id);
    const s = await createSession(org.id, "member", m.id, null, null);
    expect(await lookupSession(org.id, "member", s.token)).toMatchObject({ subject_id: m.id });
    expect(await lookupSession(other.id, "member", s.token)).toBeNull();
    expect(await lookupSession(org.id, "staff", s.token)).toBeNull();
    await revokeSession(s.token);
    expect(await lookupSession(org.id, "member", s.token)).toBeNull();
  });

  it("expire after the idle timeout", async () => {
    const { org } = await niesv();
    const m = await makeMember(org.id);
    const s = await createSession(org.id, "member", m.id, null, null);
    await sql`update sessions set last_seen_at = now() - interval '61 minutes' where subject_id = ${m.id}`;
    expect(await lookupSession(org.id, "member", s.token)).toBeNull();
  });
});

afterAll(async () => { /* pool is shared across files */ });

describe("purpose-bound codes", () => {
  it("does not accept a password-reset code for sign-in, or the reverse", async () => {
    const { org } = await niesv();
    const m = await makeMember(org.id);
    const s = { type: "member" as const, id: m.id, email: m.email, phone: null, displayName: "A" };
    const reset = await requestOtp(org, s, null, sql, "password_reset");
    if (!reset.ok) throw new Error("expected ok");
    const resetCode = devOutbox[devOutbox.length - 1].text.match(/\b(\d{6})\b/)![1];
    expect(await verifyOtp(org.id, reset.challengeId, resetCode, null, "login")).toMatchObject({ ok: false, reason: "invalid" });
    expect(await verifyOtp(org.id, reset.challengeId, resetCode, null, "password_reset")).toMatchObject({ ok: true });
  });
});
