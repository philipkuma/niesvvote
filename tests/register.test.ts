import { describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import type { Election } from "@/lib/elections";
import { MemberAdminError, requestFinancialChange } from "@/lib/member-admin";
import { importMembers } from "@/lib/members-import";
import {
  decideException, decideFreeze, freezeBlocks, proposeFreeze, publishedRegister, registerCsv, registerStatus, requestException, reviewSharedGroup, sharedGroups,
} from "@/lib/register";
import { audienceSize, createBroadcast, sendTest, startBroadcast } from "@/lib/broadcasts";
import { ballotListPdf } from "@/lib/ballot-pdf";
import { safe } from "@/lib/pdf";
import { makeMember, makeOrg, makeStaff } from "./helpers";

async function election(orgId: string, cutoff: Date | null): Promise<Election> {
  const [e] = await sql<Election[]>`insert into elections (organisation_id, slug, title, nomination_mode, fee, candidate_eligibility, nomination_form, financial_cutoff_at)
    values (${orgId}, ${`e-2027-${Date.now()}`}, 'Test election', 'online', '{"required": false}', '{}', '{"sections": []}', ${cutoff})
    returning id, organisation_id, slug, title, description, status, nomination_mode, fee, candidate_eligibility, nomination_form, financial_cutoff_at, register_publication`;
  return e;
}

describe("financial-status cut-off", () => {
  it("refuses financial changes after the cut-off; imports then only correct contacts", async () => {
    const org = await makeOrg(`rg${Date.now()}`);
    await election(org.id, new Date(Date.now() - 60_000));
    const staff = await makeStaff(org.id, ["register_officer"]);
    const m = await makeMember(org.id, { membership_no: `CUT${Date.now()}`, is_financial: true });
    await expect(requestFinancialChange(org.id, staff, m.id, false, "list", null, true)).rejects.toMatchObject({ code: "cutoff" });
    expect(MemberAdminError).toBeTruthy();
    const csv = `membership id,full name,email,telephone number,category,branch\n${m.membership_no},OBI Ada,new.addr@example.org,,Fellow,Lagos\nNEW${Date.now()},NEW Person,n@example.org,,Member,Lagos\n`;
    const r = await importMembers(org.id, csv, { contactsOnly: true, markAbsentNonFinancial: true, actorId: staff });
    expect(r.inserted).toBe(0);
    expect(r.warnings.some((w) => /not added/.test(w.problem))).toBe(true);
    const [row] = await sql`select email, is_financial from members where id = ${m.id}`;
    expect(row).toMatchObject({ email: "new.addr@example.org", is_financial: true });
  });
});

describe("register freeze", () => {
  it("needs the cut-off passed and shared contacts reviewed; a second person freezes; changed records block approval", async () => {
    const org = await makeOrg(`rf${Date.now()}`);
    const e = await election(org.id, new Date(Date.now() + 3600_000));
    const officer = await makeStaff(org.id, ["register_officer"]);
    const ro = await makeStaff(org.id, ["returning_officer"]);
    const a = await makeMember(org.id, { email: "shared@example.org" });
    const b = await makeMember(org.id, { email: "SHARED@example.org " });
    const c = await makeMember(org.id, { is_financial: false });
    expect((await freezeBlocks(org, e)).join(" ")).toMatch(/not passed/);
    await sql`update elections set financial_cutoff_at = now() - interval '1 minute' where id = ${e.id}`;
    const e2 = { ...e, financial_cutoff_at: new Date(Date.now() - 60_000) };
    const groups = await sharedGroups(org.id, e.id);
    expect(groups).toHaveLength(1);
    expect(groups[0].members.map((x) => x.id).sort()).toEqual([a.id, b.id].sort());
    await expect(proposeFreeze(org, e2, officer, null)).rejects.toThrow(/shared/);
    await reviewSharedGroup(org, e2, officer, "email", groups[0].hash, "Spouses; told to use separate addresses", null);
    const p = await proposeFreeze(org, e2, officer, null);
    expect(p.voters).toBe(2);
    await expect(decideFreeze(org, e2, officer, p.id, true, "", false, null)).rejects.toThrow(/Another/);
    // A record changes after the proposal: approval is refused.
    await sql`update members set branch = 'Abuja' where id = ${a.id}`;
    await expect(decideFreeze(org, e2, ro, p.id, true, "", false, null)).rejects.toThrow(/changed/);
    await decideFreeze(org, e2, ro, p.id, false, "Branch corrected after proposal", false, null);
    const p2 = await proposeFreeze(org, e2, officer, null);
    await decideFreeze(org, e2, ro, p2.id, true, "", false, null);
    expect(await registerStatus(e.id, a.id)).toEqual({ frozen: true, onRegister: true });
    expect(await registerStatus(e.id, c.id)).toEqual({ frozen: true, onRegister: false });

    // Exceptions after the freeze, with a second person.
    const x = await requestException(org, e2, officer, c.membership_no, "add", "Paid before cut-off; receipt 123", null);
    await expect(requestException(org, e2, officer, c.membership_no, "add", "again", null)).rejects.toThrow(/already awaiting/);
    await expect(decideException(org, e2, officer, x.id, true, "", false, null)).rejects.toThrow(/Another/);
    await decideException(org, e2, ro, x.id, true, "Receipt verified", false, null);
    expect((await registerStatus(e.id, c.id)).onRegister).toBe(true);
    const y = await requestException(org, e2, officer, b.membership_no, "remove", "Deceased", null);
    await decideException(org, e2, ro, y.id, true, "", false, null);
    expect((await registerStatus(e.id, b.id)).onRegister).toBe(false);
    const pub = await publishedRegister(org.id, e.id, "", 1);
    expect(pub.frozen).toBe(true);
    expect(pub.rows.map((r) => r.membership_no).sort()).toEqual([a.membership_no, c.membership_no].sort());
    expect(Object.keys(pub.rows[0]).sort()).toEqual(["branch", "full_name", "membership_no"]);
    const csv = await registerCsv(p2.id);
    expect(csv).toMatch(/removed by exception/);
    expect(csv).toMatch(/added by exception/);

    // Voters-only announcement uses the frozen register.
    expect((await audienceSize(org.id, "voters")).addresses).toBe(2);
    const owner = await makeStaff(org.id, ["org_owner"]);
    const bc = await createBroadcast(org.id, owner, "Voting guidelines", "## How to vote\n\nDetails.", null, "voters");
    const [o] = await sql`select id, slug, name, short_name, time_zone, brand, terminology, contacts, otp_channel, email_from, primary_domain from organisations where id = ${org.id}`;
    await sendTest(o as never, owner, "o@example.org", bc.id, null);
    expect(await startBroadcast(org.id, owner, bc.id, true, 2, null)).toBe(2);
    const sent = await sql`select email from broadcast_deliveries where broadcast_id = ${bc.id} order by email`;
    expect(sent.map((s) => s.email)).not.toContain(b.email!.toLowerCase());
  });

  it("refuses a voters-only announcement before the register is frozen", async () => {
    const org = await makeOrg(`rv${Date.now()}`);
    const owner = await makeStaff(org.id, ["org_owner"]);
    await makeMember(org.id);
    const bc = await createBroadcast(org.id, owner, "S", "B", null, "voters");
    const [o] = await sql`select id, slug, name, short_name, time_zone, brand, terminology, contacts, otp_channel, email_from, primary_domain from organisations where id = ${org.id}`;
    await sendTest(o as never, owner, "o@example.org", bc.id, null);
    await expect(startBroadcast(org.id, owner, bc.id, true, 0, null)).rejects.toThrow(/frozen/);
  });
});

describe("PDF text", () => {
  it("keeps names with accents and smart quotes printable", async () => {
    expect(safe("Ọlá Adébáyọ̀ – “Chairman”")).toBe('Ola Adebayo - "Chairman"');
  });

  it("builds a ballot list even with no cleared candidates", async () => {
    const org = await makeOrg(`bl${Date.now()}`);
    const e = await election(org.id, null);
    const r = await ballotListPdf(org, e);
    expect(r.count).toBe(0);
    expect(Buffer.from(r.pdf).subarray(0, 4).toString()).toBe("%PDF");
  });
});
