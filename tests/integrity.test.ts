import { describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { audit, verifyAuditChain } from "@/lib/audit";
import { approveAndPublish, createNotice, publicNotices, submitForApproval, withdraw } from "@/lib/notices";
import { importMembers, normalisePhone } from "@/lib/members-import";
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

  it("seeds the published guidelines and keeps FAQs as drafts", async () => {
    const { org } = await niesv();
    const pub = await publicNotices(org.id, ["guideline", "faq"]);
    expect(pub.filter((n) => n.kind === "guideline")).toHaveLength(1);
    expect(pub.filter((n) => n.kind === "faq")).toHaveLength(0);
  });
});

describe("member register import", () => {
  it("normalises Nigerian phone numbers", () => {
    expect(normalisePhone("0803 123 4567")).toBe("+2348031234567");
    expect(normalisePhone("2348031234567")).toBe("+2348031234567");
    expect(normalisePhone("+447700900123")).toBe("+447700900123");
    expect(normalisePhone("12345")).toBeNull();
  });

  it("imports, updates, reports problems and logs financial-status changes", async () => {
    const org = await makeOrg(`imp${Date.now()}`);
    const v1 = [
      "Membership No,First Name,Last Name,Email,Phone,Grade,Branch,Is Financial,Financial As Of,Chapter",
      'F/0001,Ada,Obi,ADA@Example.org,08031234567,Fellow,Lagos,Yes,2026-11-01,"Lagos, Island"',
      "F/0002,Bola,Ade,shared@example.org,,Fellow,Abuja,No,,",
      "F/0003,Chidi,Eze,shared@example.org,not-a-phone,Associate,Enugu,yes,,",
      "F/0003,Dup,Row,,,,,,,",
      ",Missing,Number,,,,,,,",
      "F/0004,No,Contact,,,Fellow,Kano,1,,",
    ].join("\n");
    const dry = await importMembers(org.id, v1, { dryRun: true });
    expect(dry.inserted).toBe(0);
    const [{ n: none }] = await sql`select count(*)::int as n from members where organisation_id = ${org.id}`;
    expect(none).toBe(0);

    const r = await importMembers(org.id, v1);
    expect(r.inserted).toBe(4);
    expect(r.errors.map((e) => e.line)).toEqual([5, 6]);
    expect(r.sharedEmails).toEqual(["shared@example.org"]);
    expect(r.warnings.some((w) => w.problem.includes("not-a-phone"))).toBe(true);
    expect(r.warnings.some((w) => w.problem.includes("F/0004"))).toBe(true);
    const [ada] = await sql`select email, phone, attributes from members where organisation_id = ${org.id} and membership_no = 'F/0001'`;
    expect(ada).toMatchObject({ email: "ada@example.org", phone: "+2348031234567", attributes: { chapter: "Lagos, Island" } });

    const v2 = ["membership_no,first_name,last_name,email,is_financial", "F/0002,Bola,Ade,bola@example.org,yes"].join("\n");
    const r2 = await importMembers(org.id, v2);
    expect(r2).toMatchObject({ updated: 1, financialChanges: 1 });
    const [chg] = await sql`select field, old_value, new_value, state from member_status_changes where organisation_id = ${org.id}`;
    expect(chg).toMatchObject({ field: "is_financial", old_value: "false", new_value: "true", state: "approved" });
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

describe("phone normalisation edge cases from the NIESV list", () => {
  it("handles spaces, several numbers in one cell and landlines", () => {
    expect(normalisePhone("8033224985")).toBe("+2348033224985");
    expect(normalisePhone("0701166 3948")).toBe("+2347011663948");
    expect(normalisePhone("080 335 43027")).toBe("+2348033543027");
    expect(normalisePhone("08037170026 ; 0818574483")).toBe("+2348037170026");
    expect(normalisePhone("01-2702212 08033050444")).toBe("+2348033050444");
    expect(normalisePhone("01-614167")).toBeNull();
    expect(normalisePhone("803360217")).toBeNull();
  });
});
