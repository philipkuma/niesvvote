// Outbound email and SMS. Providers are selected by environment variables.
// In development (no provider configured, NODE_ENV !== "production") messages
// are written to the server log so the flow can be tested end to end.

export type SendResult = { status: "sent" | "logged" | "failed"; providerRef?: string; error?: string };

export type EmailMessage = { to: string; subject: string; text: string; fromName?: string; fromAddress?: string | null };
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
      body: JSON.stringify({ from, to: [m.to], subject: m.subject, text: m.text }),
    });
    const body = (await r.json().catch(() => ({}))) as { id?: string; message?: string };
    return r.ok ? { status: "sent", providerRef: body.id } : { status: "failed", error: body.message ?? `HTTP ${r.status}` };
  } catch (e) {
    return { status: "failed", error: (e as Error).message };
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
