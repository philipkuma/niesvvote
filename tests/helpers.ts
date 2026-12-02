import { sql } from "@/lib/db";
import type { Organisation } from "@/lib/tenant";
import type { Election } from "@/lib/elections";
import type { MemberLite } from "@/lib/nominations";
import { currentElection } from "@/lib/elections";

const orgCols = sql`id, slug, name, short_name, time_zone, brand, terminology, contacts, otp_channel, email_from, primary_domain`;

export async function niesv() {
  const [org] = await sql<Organisation[]>`select ${orgCols} from organisations where slug = 'niesv'`;
  const e = (await currentElection(org.id))!;
  const [pos] = await sql<{ id: string }[]>`select id from positions where election_id = ${e.id} order by sort_order limit 1`;
  return { org, e, positionId: pos.id };
}

let n = 0;
export async function makeMember(orgId: string, over: Partial<MemberLite> = {}): Promise<MemberLite> {
  n++;
  const [m] = await sql<MemberLite[]>`
    insert into members (organisation_id, membership_no, first_name, last_name, email, phone, grade, branch, is_financial, status)
    values (${orgId}, ${over.membership_no ?? `T${Date.now()}${n}`}, ${over.first_name ?? "Ada"}, ${over.last_name ?? `Obi${n}`},
            ${over.email === undefined ? `member${n}.${Date.now()}@example.org` : over.email}, ${over.phone ?? null},
            ${over.grade === undefined ? "Fellow" : over.grade}, ${over.branch ?? "Lagos"}, ${over.is_financial ?? true}, ${over.status ?? "active"})
    returning *`;
  return m;
}

export async function makeOrg(slug: string): Promise<Organisation> {
  const [o] = await sql<Organisation[]>`
    insert into organisations (slug, name, short_name) values (${slug}, ${slug.toUpperCase() + " Org"}, ${slug.toUpperCase()})
    returning ${orgCols}`;
  return o;
}

export async function makeStaff(orgId: string, roles: string[]) {
  n++;
  const [u] = await sql<{ id: string }[]>`
    insert into staff_users (organisation_id, email, full_name, password_hash, roles)
    values (${orgId}, ${`staff${n}.${Date.now()}@example.org`}, ${"Staff " + n}, 'x', ${roles}) returning id`;
  return u.id;
}

/** A moment inside the seeded issuance window (1 Dec 2026, WAT). */
export const IN_ISSUANCE = new Date("2026-12-01T10:00:00+01:00");
export const BEFORE_ISSUANCE = new Date("2026-11-29T23:00:00+01:00");
export const AFTER_ISSUANCE = new Date("2026-12-15T00:00:01+01:00");

export async function setFee(e: Election, fee: Election["fee"]) {
  await sql`update elections set fee = ${sql.json(fee as never)} where id = ${e.id}`;
  return { ...e, fee };
}
