import { sql, type Tx } from "./db";

export type Organisation = {
  id: string;
  slug: string;
  name: string;
  short_name: string;
  time_zone: string;
  brand: { primary_colour?: string; accent_colour?: string; logo_url?: string | null; logo_data_url?: string | null };
  terminology: Record<string, string>;
  contacts: Record<string, string>;
  otp_channel: "email" | "sms" | "email_then_sms" | "sms_then_email";
  email_from: string | null;
  primary_domain: string | null;
};

const cols = sql`id, slug, name, short_name, time_zone, brand, terminology, contacts, otp_channel, email_from, primary_domain`;

/**
 * Resolve the tenant from the request host. Each organisation is reached on
 * its own domain or subdomain; DEFAULT_ORG_SLUG is used for localhost and
 * single-tenant deployments.
 */
export async function resolveOrgByHost(host: string | null, tx: Tx = sql): Promise<Organisation | null> {
  const h = (host ?? "").split(":")[0].toLowerCase();
  if (h) {
    const [byDomain] = await tx<Organisation[]>`
      select ${cols} from organisations o
      where o.primary_domain = ${h}
         or o.id = (select organisation_id from organisation_domains where domain = ${h})
      limit 1`;
    if (byDomain) return byDomain;
    const sub = h.split(".")[0];
    const base = process.env.PLATFORM_BASE_DOMAIN;
    if (base && h.endsWith(`.${base}`)) {
      const [bySub] = await tx<Organisation[]>`select ${cols} from organisations where slug = ${sub}`;
      if (bySub) return bySub;
    }
  }
  const fallback = process.env.DEFAULT_ORG_SLUG;
  if (fallback) {
    const [o] = await tx<Organisation[]>`select ${cols} from organisations where slug = ${fallback}`;
    return o ?? null;
  }
  return null;
}

export function term(org: Organisation, key: string, fallback: string): string {
  return org.terminology?.[key] ?? fallback;
}
