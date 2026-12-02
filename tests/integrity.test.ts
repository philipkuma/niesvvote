import { describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { audit, verifyAuditChain } from "@/lib/audit";
import { approveAndPublish, createNotice, publicNotices, submitForApproval, withdraw } from "@/lib/notices";
import { cleanPhone, importMembers, splitFullName } from "@/lib/members-import";
import { putPrivate, sniffType } from "@/lib/storage";
import { resolveOrgByHost } from "@/lib/tenant";
import { makeOrg, makeStaff, niesv } from "./helpers";

describe("audit log", () => {
  it("is append-only", async () => {
    const { org } = await niesv();
    await audit({ organisationId: org.id, actorType: "system", action: "test.event" });
    await expect(sql`update audit_events set action = 'changed' where action = 'test.event'`).rejects.toThrow(/append-only/);
    await expect(sql`delete from audit_events where action = 'test.event'`).rejects.toThrow(/append-only/);
  });

  it("drops forbidden keys such as codes and passwords from details", async () => {
    const { org } = await niesv();
    await audit({ organisationId: org.id, actorType: "system", action: "test.scrub", detail: { otp_code: "123456", password: "p", kept: 1 } });
    const [r] = await sql`select detail from audit_events where action = 'test.scrub' order by seq desc limit 1`;
    expect(r.detail).toEqual({ kept: 1 });
  });

  it("detects tampering through the hash chain", async () => {
    const { org } = await niesv();
    await audit({ organisationId: org.id, actorType: "system", action: "test.chain" });
    expect((await verifyAuditChain()).ok).toBe(true);
    // Simulate a privileged attacker bypassing the trigger.
    await sql.begin(async (tx) => {
      await tx`alter table audit_events disable trigger audit_events_no_update`;
      await tx`update audit_events set reason = 'tampered' where action = 'test.chain'`;
      const v = await verifyAuditChain(tx);
      expect(v.ok).toBe(false);
      throw new Error("rollback");
    }).catch((e) => { if (e.message !== "rollback") throw e; });
    expect((await verifyAuditChain()).ok).toBe(true);
  });
});

describe("notices maker-checker", () => {
  it("prevents the author from approving and supersedes the previous version on publish", async () => {
    const { org, e } = await niesv();
    const editor = await makeStaff(org.id, ["content_editor", "content_approver"]);
    const approver = await makeStaff(org.id, ["content_approver"]);
    const v1 = await createNotice(org.id, e.id, editor, { kind: "notice", title: "Test notice", body: "Body", publishAt: null, pinned: false }, null);
    await submitForApproval(org.id, editor, v1.id, null);
    await expect(approveAndPublish(org.id, editor, v1.id, null)).rejects.toThrow(/cannot approve/);
    await approveAndPublish(org.id, approver, v1.id, null);
    expect((await publicNotices(org.id)).some((n) => n.id === v1.id)).toBe(true);

    const v2 = await createNotice(org.id, e.id, editor, { kind: "notice", title: "Test notice", body: "Body v2", publishAt: null, pinned: false, supersedesId: v1.id }, null);
    await submitForApproval(org.id, editor, v2.id, null);
    await approveAndPublish(org.id, approver, v2.id, null);
    const pub = await publicNotices(org.id);
    expect(pub.some((n) => n.id === v1.id)).toBe(false);
    expect(pub.find((n) => n.id === v2.id)?.version).toBe(2);

    await expect(withdraw(org.id, approver, v2.id, "", null)).rejects.toThrow(/reason/);
    await withdraw(org.id, approver, v2.id, "Issued in error", null);
    expect((await publicNotices(org.id)).some((n) => n.id === v2.id)).toBe(false);
  });

  it("does not show scheduled notices before their publish time, or drafts", async () => {
    const { org, e } = await niesv();
    const a = await makeStaff(org.id, ["content_editor"]);
    const b = await makeStaff(org.id, ["content_approver"]);
    const n = await createNotice(org.id, e.id, a, { kind: "notice", title: "Future", body: "x", publishAt: "2099-01-01T00:00:00+01:00", pinned: false }, null);
    expect((await publicNotices(org.id)).some((x) => x.id === n.id)).toBe(false);
    await submitForApproval(org.id, a, n.id, null);
    await approveAndPublish(org.id, b, n.id, null);
    expect((await publicNotices(org.id)).some((x) => x.id === n.id)).toBe(false);
  });

  it("seeds the published guidelines and the published help content", async () => {
    const { org } = await niesv();
    const pub = await publicNotices(org.id, ["guideline", "faq"]);
    expect(pub.filter((n) => n.kind === "guideline")).toHaveLength(1);
    expect(pub.filter((n) => n.kind === "faq" && n.sort_order >= 10).length).toBeGreaterThanOrEqual(17);
  });
});

describe("member register import", () => {
  it("keeps phone numbers exactly as supplied and splits surname-first names", () => {
    expect(cleanPhone("  +2348031234567 ")).toBe("+2348031234567");
    expect(cleanPhone("8031234567")).toBe("8031234567");
    expect(cleanPhone("")).toBeNull();
    expect(splitFullName("OKAFOR Adaeze Ngozi")).toEqual({ title: null, last: "Okafor", first: "Adaeze Ngozi" });
    expect(splitFullName("ALHAJI BELLO, Musa")).toEqual({ title: "Alhaji", last: "Bello", first: "Musa" });
    expect(splitFullName("O'NEIL-ADE")).toEqual({ title: null, last: "O'Neil-Ade", first: "-" });
  });

  it("imports the six-column template, reports problems and logs financial-status changes", async () => {
    const org = await makeOrg(`imp${Date.now()}`);
    const v1 = [
      "membership_id,full_name,email,telephone,category,branch",
      "F0001,OKAFOR Ada,ADA@Example.org,+2348031234567,FELLOW,Lagos",
      "M0002,ADE Bola,shared@example.org,08031110002,MEMBER,Abuja",
      "M0003,EZE Chidi,shared@example.org,,Member,Enugu",
      "M0003,DUP Row,,,,",
      ",MISSING Number,,,,",
      "F0004,NOCONTACT Kemi,,,Fellow,Kano",
    ].join("\n");
    const dry = await importMembers(org.id, v1, { dryRun: true });
    expect(dry.inserted).toBe(0);
    const [{ n: none }] = await sql`select count(*)::int as n from members where organisation_id = ${org.id}`;
    expect(none).toBe(0);

    const r = await importMembers(org.id, v1, { asOf: "2026-12-01" });
    expect(r.inserted).toBe(4);
    expect(r.errors.map((e) => e.line)).toEqual([5, 6]);
    expect(r.sharedEmails).toEqual(["shared@example.org"]);
    expect(r.warnings.some((w) => w.problem.includes("08031110002") && w.problem.includes("international format"))).toBe(true);
    expect(r.warnings.some((w) => w.problem.includes("F0004"))).toBe(true);
    const [ada] = await sql`select first_name, last_name, email, phone, grade, is_financial, financial_as_of::text as as_of from members where organisation_id = ${org.id} and membership_no = 'F0001'`;
    expect(ada).toMatchObject({ first_name: "Ada", last_name: "Okafor", email: "ada@example.org", phone: "+2348031234567", grade: "Fellow", is_financial: true, as_of: "2026-12-01" });
    const [bola] = await sql`select phone from members where organisation_id = ${org.id} and membership_no = 'M0002'`;
    expect(bola.phone).toBe("08031110002");

    // Second list drops M0003: optionally marked non-financial, with a logged change.
    const v2 = ["MembershipNo,FullName,EmailAddress,Telephone,Category,Branch", "F0001,OKAFOR Ada,ada@example.org,+2348031234567,FELLOW,Lagos",
      "M0002,ADE Bola,bola@example.org,+2348031110002,MEMBER,Abuja", "F0004,NOCONTACT Kemi,,,Fellow,Kano"].join("\n");
    const r2 = await importMembers(org.id, v2, { markAbsentNonFinancial: true });
    expect(r2).toMatchObject({ updated: 1, unchanged: 2, markedNonFinancial: 1 });
    const [chidi] = await sql`select is_financial from members where organisation_id = ${org.id} and membership_no = 'M0003'`;
    expect(chidi.is_financial).toBe(false);
    const [chg] = await sql`select field, old_value, new_value from member_status_changes where organisation_id = ${org.id}`;
    expect(chg).toMatchObject({ field: "is_financial", old_value: "true", new_value: "false" });
  });

  it("rejects a file without the required columns", async () => {
    const org = await makeOrg(`imq${Date.now()}`);
    await expect(importMembers(org.id, "name_only\nX")).rejects.toThrow(/Missing required column/);
  });
});

describe("uploads and tenancy", () => {
  it("accepts files by content, not by name", async () => {
    expect(sniffType(Buffer.from("%PDF-1.7 ..."))).toMatchObject({ mime: "application/pdf" });
    expect(sniffType(Buffer.from("<html><script>"))).toBeNull();
    await expect(putPrivate("org", "x", Buffer.from("<svg onload=alert(1)>"))).rejects.toMatchObject({ code: "upload_type" });
    await expect(putPrivate("org", "x", Buffer.alloc(6 * 1024 * 1024, 0x25))).rejects.toMatchObject({ code: "upload_size" });
    const ok = await putPrivate("org", "x", Buffer.from("%PDF-1.4 test"));
    expect(ok.key).toMatch(/^org\/x\/[0-9a-f-]+\.pdf$/);
  });

  it("resolves the tenant from its domain and falls back to the default slug", async () => {
    const o = await makeOrg(`dom${Date.now()}`);
    await sql`update organisations set primary_domain = ${`vote.${o.slug}.org`} where id = ${o.id}`;
    expect((await resolveOrgByHost(`vote.${o.slug}.org:443`))?.id).toBe(o.id);
    process.env.DEFAULT_ORG_SLUG = "niesv";
    expect((await resolveOrgByHost("localhost:3000"))?.slug).toBe("niesv");
    delete process.env.DEFAULT_ORG_SLUG;
    expect(await resolveOrgByHost("unknown.example")).toBeNull();
  });
});

describe("help content", () => {
  it("lets editors publish FAQs directly but still requires approval for notices", async () => {
    const { org, e } = await niesv();
    const { publishDirect } = await import("@/lib/notices");
    const editor = await makeStaff(org.id, ["content_editor"]);
    const faq = await createNotice(org.id, e.id, editor, { kind: "faq", title: "Q?", body: "A.", publishAt: null, pinned: false }, null);
    await publishDirect(org.id, editor, faq.id, null);
    expect((await publicNotices(org.id, ["faq"])).some((n) => n.id === faq.id)).toBe(true);
    const notice = await createNotice(org.id, e.id, editor, { kind: "notice", title: "N", body: "B", publishAt: null, pinned: false }, null);
    await expect(publishDirect(org.id, editor, notice.id, null)).rejects.toThrow(/second person/);
  });
});
