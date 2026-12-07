import type { Organisation } from "./tenant";
import { emailBrand, senderFor } from "./broadcasts";
import { renderHtml, renderText } from "./email-render";
import { sendEmail } from "./notify";

/** A branded transactional email to one member. Never throws: a failed notice must not undo the action that caused it. */
export async function mailMember(org: Organisation, to: string | null, subject: string, body: string) {
  if (!to) return { status: "skipped" as const };
  try {
    const brand = emailBrand(org);
    const from = senderFor(org);
    return await sendEmail({
      to, subject, text: renderText(subject, body, brand), html: renderHtml(subject, body, brand),
      fromName: from.name, fromAddress: from.address, replyTo: org.contacts.email ?? null,
    });
  } catch (err) {
    console.error("mailMember failed", (err as Error).message);
    return { status: "failed" as const };
  }
}

export function portalUrl(org: Organisation, path: string) {
  return org.primary_domain ? `https://${org.primary_domain}${path}` : path;
}
