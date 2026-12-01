import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

export function sha256Hex(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

/** Numeric one-time code with uniform distribution. */
export function numericCode(length = 6): string {
  let s = "";
  for (let i = 0; i < length; i++) s += randomInt(0, 10).toString();
  return s;
}

function otpSecret(): string {
  const s = process.env.OTP_SECRET;
  if (!s || s.length < 32) throw new Error("OTP_SECRET must be set (at least 32 characters)");
  return s;
}

/** The code is bound to its challenge id so a stolen hash cannot be replayed elsewhere. */
export function hashOtp(challengeId: string, code: string): string {
  return createHmac("sha256", otpSecret()).update(`${challengeId}:${code}`).digest("hex");
}

export function safeEqualHex(a: string, b: string): boolean {
  const ba = Buffer.from(a, "hex");
  const bb = Buffer.from(b, "hex");
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

export function maskEmail(email: string): string {
  const [user, domain] = email.split("@");
  if (!domain) return "***";
  const [host, ...tld] = domain.split(".");
  const m = (s: string) => (s.length <= 1 ? "*" : s[0] + "***");
  return `${m(user)}@${m(host)}.${tld.join(".")}`;
}

export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return digits.length < 4 ? "***" : `***${digits.slice(-4)}`;
}
