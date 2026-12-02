import { describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { decideFinancialChange, pendingFinancialChanges, requestFinancialChange } from "@/lib/member-admin";
import { approveAndPublish, createNotice, publishDirect, submitForApproval } from "@/lib/notices";
import { createBroadcast, processBroadcast, progress, sendTest, startBroadcast, updateBroadcast } from "@/lib/broadcasts";
import { parseBlocks, renderHtml, renderText } from "@/lib/email-render";
import { devOutbox } from "@/lib/notify";
import { makeMember, makeOrg, makeStaff } from "./helpers";

describe("owner exemption from second-person approval", () => {
  it("applies the owner's financial-status change at once and records it as an override", async () => {
    const org = await makeOrg(`ow${Date.now()}`);
    const m = await makeMember(org.id, { is_financial: false });
    const owner = await makeStaff(org.id, ["org_owner"]);
    expect(await requestFinancialChange(org.id, owner, m.id, true, "Receipt seen", null, true)).toBe("applied");
    const [row] = await sql`select is_financial from members where id = ${m.id}`;
    expect(row.is_financial).toBe(true);
    expect(await pendingFinancialChanges(org.id)).toHaveLength(0);
    const [a] = await sql`select detail from audit_events where organisation_id = ${org.id} and action = 'member.financial_change_approved'`;
    expect(a.detail.owner_override).toBe(true);
  });

  it("lets the owner approve a change they requested, but not other staff", async () => {
    const org = await makeOrg(`ox${Date.now()}`);
    const m = await makeMember(org.id, { is_financial: true });
    const owner = await makeStaff(org.id, ["org_owner"]);
    await requestFinancialChange(org.id, owner, m.id, false, "Not on list", null, false);
    const [p] = await pendingFinancialChanges(org.id);
    await expect(decideFinancialChange(org.id, owner, p.id, true, null, false)).rejects.toMatchObject({ code: "self" });
    await decideFinancialChange(org.id, owner, p.id, true, null, true);
    const [row] = await sql`select is_financial from members where id = ${m.id}`;
    expect(row.is_financial).toBe(false);
  });

  it("lets the owner publish a notice directly or approve their own; others still need a second person", async () => {
    const org = await makeOrg(`oy${Date.now()}`);
    const owner = await makeStaff(org.id, ["org_owner"]);
    const editor = await makeStaff(org.id, ["content_editor", "content_approver"]);
    const a = await createNotice(org.id, null, editor, { kind: "notice", title: "A", body: "x", publishAt: null, pinned: false }, null);
    await expect(publishDirect(org.id, editor, a.id, null, false)).rejects.toThrow(/second person/);
    await publishDirect(org.id, owner, a.id, null, true);
    const b = await createNotice(org.id, null, owner, { kind: "guideline", title: "B", body: "y", publishAt: null, pinned: false }, null);
    await submitForApproval(org.id, owner, b.id, null);
    await approveAndPublish(org.id, owner, b.id, null, true);
    const states = await sql`select title, state from notices where organisation_id = ${org.id} order by title`;
    expect(states.map((s) => s.state)).toEqual(["published", "published"]);
    const c = await createNotice(org.id, null, editor, { kind: "notice", title: "C", body: "z", publishAt: null, pinned: false }, null);
    await submitForApproval(org.id, editor, c.id, null);
    await expect(approveAndPublish(org.id, editor, c.id, null, false)).rejects.toThrow(/another approver/i);
  });
});

describe("email rendering", () => {
  const brand = { orgName: "Org", committee: "Committee", logoUrl: null, primary: "#1F2B66", accent: "#B08A2E", footer: "Footer" };
  const body = "## Key dates\n\n| Stage | Dates |\n| --- | --- |\n| Voting | 15 – 22 Mar |\n\n1. Go to www.niesvvote.org\n2. Enter **ID**\n\n- Email a@b.org\n\n<script>alert(1)</script> [site](https://x.org)";

  it("parses headings, tables, steps and bullets", () => {
    expect(parseBlocks(body).map((b) => b.t)).toEqual(["h", "table", "ol", "ul", "p"]);
  });

  it("escapes markup and links addresses", () => {
    const html = renderHtml("Hello <b>", body, brand);
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain('href="https://www.niesvvote.org"');
    expect(html).toContain('href="mailto:a@b.org"');
    expect(html).toContain('href="https://x.org"');
    expect(html).toContain("<strong>ID</strong>");
    expect(html).toContain("Hello &lt;b&gt;");
  });

  it("produces a readable text version", () => {
    const t = renderText("Hi", body, brand);
    expect(t).toContain("KEY DATES");
    expect(t).toContain("Voting: 15 – 22 Mar");
    expect(t).toContain("2. Enter ID");
    expect(t).toContain("site (https://x.org)");
  });
});

describe("announcements to members", () => {
  it("needs a fresh test, the owner, and the exact recipient count; sends one email per address", async () => {
    const [base] = await sql`select ${sql`id, slug, name, short_name, time_zone, brand, terminology, contacts, otp_channel, email_from, primary_domain`} from organisations where slug = 'niesv'`;
    const org = await makeOrg(`bc${Date.now()}`);
    const o = { ...base, id: org.id, contacts: { email: "committee@example.org" } } as never;
    const owner = await makeStaff(org.id, ["org_owner"]);
    for (let i = 0; i < 205; i++) await makeMember(org.id, { email: `p${i}@example.org` });
    await makeMember(org.id, { email: "P0@Example.org " }); // shares an address
    await makeMember(org.id, { email: null });
    await makeMember(org.id, { email: "gone@example.org", status: "removed" });

    const { id } = await createBroadcast(org.id, owner, "Portal live", "## Hello\n\nVisit www.niesvvote.org", null);
    await expect(startBroadcast(org.id, owner, id, true, 205, null)).rejects.toThrow(/test/);
    await sendTest(o, owner, "owner@example.org", id, null);
    await updateBroadcast(org.id, owner, id, "Portal live", "## Hello\n\nVisit www.niesvvote.org now", null);
    await expect(startBroadcast(org.id, owner, id, true, 205, null)).rejects.toThrow(/test/);
    await sendTest(o, owner, "owner@example.org", id, null);
    await expect(startBroadcast(org.id, owner, id, false, 205, null)).rejects.toThrow(/owner/);
    await expect(startBroadcast(org.id, owner, id, true, 206, null)).rejects.toThrow(/205/);
    expect(await startBroadcast(org.id, owner, id, true, 205, null)).toBe(205);
    await expect(updateBroadcast(org.id, owner, id, "x", "y", null)).rejects.toThrow(/already/);

    const before = devOutbox.length;
    const p = await processBroadcast(o, owner, id, 30_000, null);
    expect(p).toMatchObject({ total: 205, sent: 205, failed: 0, remaining: 0, done: true });
    const sent = devOutbox.slice(before).map((m) => m.to);
    expect(sent).toHaveLength(205);
    expect(new Set(sent).size).toBe(205);
    expect(sent).not.toContain("gone@example.org");
    const [b] = await sql`select state, finished_at from broadcasts where id = ${id}`;
    expect(b.state).toBe("sent");
    // Calling again sends nothing more.
    await processBroadcast(o, owner, id, 5_000, null);
    expect(devOutbox.length - before).toBe(205);
    expect((await progress(id)).sent).toBe(205);
  }, 60_000);

  it("resends a batch left mid-flight with the same idempotency key", async () => {
    const [base] = await sql`select ${sql`id, slug, name, short_name, time_zone, brand, terminology, contacts, otp_channel, email_from, primary_domain`} from organisations where slug = 'niesv'`;
    const org = await makeOrg(`bd${Date.now()}`);
    const o = { ...base, id: org.id } as never;
    const owner = await makeStaff(org.id, ["org_owner"]);
    for (let i = 0; i < 3; i++) await makeMember(org.id, { email: `q${i}@example.org` });
    const { id } = await createBroadcast(org.id, owner, "S", "B", null);
    await sendTest(o, owner, "o@example.org", id, null);
    await startBroadcast(org.id, owner, id, true, 3, null);
    // Simulate a request that claimed the batch and died.
    await sql`update broadcast_deliveries set status = 'sending', batch_key = 'k1', claimed_at = now() - interval '10 minutes' where broadcast_id = ${id}`;
    const p = await processBroadcast(o, owner, id, 10_000, null);
    expect(p.sent).toBe(3);
    const keys = await sql`select distinct batch_key from broadcast_deliveries where broadcast_id = ${id}`;
    expect(keys.map((k) => k.batch_key)).toEqual(["k1"]);
  }, 30_000);
});
