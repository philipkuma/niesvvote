// Outbound email and SMS. Providers are selected by environment variables.
// In development (no provider configured, NODE_ENV !== "production") messages
// are written to the server log so the flow can be tested end to end.

export type SendResult = { status: "sent" | "logged" | "failed"; providerRef?: string; error?: string };

export type EmailMessage = { to: string; subject: string; text: string; html?: string; fromName?: string; fromAddress?: string | null; replyTo?: string | null };
export type SmsMessage = { to: string; text: string; senderId?: string };

const isProd = () => process.env.NODE_ENV === "production";

// Captured messages for tests.
export const devOutbox: Array<{ channel: "email" | "sms"; to: string; text: string }> = [];

export async function sendEmail(m: EmailMessage): Promise<SendResult> {
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    if (isProd()) return { status: "failed", error: "No email provider configured" };
    devOutbox.push({ channel: "email", to: m.to, text: m.text });
    console.info(`[dev email] to=${m.to} subject="${m.subject}"\n${m.text}`);
    return { status: "logged" };
  }
  try {
    const from = `${m.fromName ?? "Election Portal"} <${m.fromAddress || process.env.EMAIL_FROM}>`;
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [m.to], subject: m.subject, text: m.text, ...(m.html ? { html: m.html } : {}), ...(m.replyTo ? { reply_to: m.replyTo } : {}) }),
    });
    const body = (await r.json().catch(() => ({}))) as { id?: string; message?: string };
    return r.ok ? { status: "sent", providerRef: body.id } : { status: "failed", error: body.message ?? `HTTP ${r.status}` };
  } catch (e) {
    return { status: "failed", error: (e as Error).message };
  }
}

export type BatchEmail = { to: string; subject: string; text: string; html: string; from: string; replyTo?: string | null };
export type BatchResult = { status: "sent" | "logged"; ids: (string | null)[] } | { status: "failed"; retryable: boolean; error: string; retryAfterMs?: number };

/**
 * Sends up to 100 emails in one Resend batch call. The idempotency key makes a retried
 * batch a no-op at Resend, so a request that dies mid-send never emails anyone twice.
 */
export async function sendEmailBatch(items: BatchEmail[], idempotencyKey: string): Promise<BatchResult> {
  if (items.length === 0) return { status: "sent", ids: [] };
  if (items.length > 100) throw new Error("A batch holds at most 100 emails.");
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    if (isProd()) return { status: "failed", retryable: false, error: "No email provider configured" };
    for (const m of items) devOutbox.push({ channel: "email", to: m.to, text: m.text });
    console.info(`[dev email batch] ${items.length} emails, key=${idempotencyKey}`);
    return { status: "logged", ids: items.map(() => null) };
  }
  try {
    const r = await fetch("https://api.resend.com/emails/batch", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
      body: JSON.stringify(items.map((m) => ({
        from: m.from, to: [m.to], subject: m.subject, text: m.text, html: m.html, ...(m.replyTo ? { reply_to: m.replyTo } : {}),
      }))),
    });
    const body = (await r.json().catch(() => ({}))) as { data?: { id: string }[]; message?: string };
    if (r.ok) return { status: "sent", ids: items.map((_, i) => body.data?.[i]?.id ?? null) };
    const retryable = r.status === 429 || r.status >= 500;
    const ra = Number(r.headers.get("retry-after"));
    return { status: "failed", retryable, error: body.message ?? `HTTP ${r.status}`, retryAfterMs: Number.isFinite(ra) && ra > 0 ? ra * 1000 : undefined };
  } catch (e) {
    return { status: "failed", retryable: true, error: (e as Error).message };
  }
}

export async function sendSms(m: SmsMessage): Promise<SendResult> {
  const key = process.env.TERMII_API_KEY;
  if (!key) {
    if (isProd()) return { status: "failed", error: "No SMS provider configured" };
    devOutbox.push({ channel: "sms", to: m.to, text: m.text });
    console.info(`[dev sms] to=${m.to}\n${m.text}`);
    return { status: "logged" };
  }
  try {
    const r = await fetch(`${process.env.TERMII_BASE_URL ?? "https://api.ng.termii.com"}/api/sms/send`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: key,
        to: m.to.replace(/^\+/, ""),
        from: m.senderId ?? process.env.TERMII_SENDER_ID,
        sms: m.text,
        type: "plain",
        channel: process.env.TERMII_CHANNEL ?? "dnd",
      }),
    });
    const body = (await r.json().catch(() => ({}))) as { message_id?: string; message?: string };
    return r.ok ? { status: "sent", providerRef: body.message_id } : { status: "failed", error: body.message ?? `HTTP ${r.status}` };
  } catch (e) {
    return { status: "failed", error: (e as Error).message };
  }
}
