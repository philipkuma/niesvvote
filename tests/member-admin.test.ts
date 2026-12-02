import { describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { decideFinancialChange, memberChanges, pendingFinancialChanges, requestFinancialChange, updateContact } from "@/lib/member-admin";
import { makeMember, makeOrg, makeStaff } from "./helpers";

describe("Committee member tools", () => {
  it("corrects contact details with a reason and logs each change", async () => {
    const org = await makeOrg(`ma${Date.now()}`);
    const m = await makeMember(org.id, { email: "old@example.org", phone: null });
    const officer = await makeStaff(org.id, ["register_officer"]);
    await expect(updateContact(org.id, officer, m.id, { email: "new@example.org", phone: "", reason: " " }, null)).rejects.toMatchObject({ code: "reason" });
    await expect(updateContact(org.id, officer, m.id, { email: "not-an-email", phone: "", reason: "x" }, null)).rejects.toMatchObject({ code: "email" });
    await updateContact(org.id, officer, m.id, { email: "NEW@example.org", phone: " +2348031234567 ", reason: "Member emailed the Committee" }, null);
    const [row] = await sql`select email, phone from members where id = ${m.id}`;
    expect(row).toEqual({ email: "new@example.org", phone: "+2348031234567" });
    const changes = await memberChanges(org.id, m.id);
    expect(changes.map((c) => c.field).sort()).toEqual(["email", "phone"]);
    expect(changes.every((c) => c.state === "approved" && c.reason === "Member emailed the Committee")).toBe(true);
    await expect(updateContact(org.id, officer, m.id, { email: "new@example.org", phone: "+2348031234567", reason: "again" }, null)).rejects.toMatchObject({ code: "nochange" });
  });

  it("requires a second person to approve a financial-status change", async () => {
    const org = await makeOrg(`mb${Date.now()}`);
    const m = await makeMember(org.id, { is_financial: false });
    const secretary = await makeStaff(org.id, ["register_officer"]);
    const chairman = await makeStaff(org.id, ["returning_officer"]);
    await requestFinancialChange(org.id, secretary, m.id, true, "Dues receipt seen", null);
    await expect(requestFinancialChange(org.id, secretary, m.id, true, "again", null)).rejects.toMatchObject({ code: "pending" });
    const [p] = await pendingFinancialChanges(org.id);
    expect(p.member_id).toBe(m.id);
    let [row] = await sql`select is_financial from members where id = ${m.id}`;
    expect(row.is_financial).toBe(false);
    await expect(decideFinancialChange(org.id, secretary, p.id, true, null)).rejects.toMatchObject({ code: "self" });
    await decideFinancialChange(org.id, chairman, p.id, true, null);
    [row] = await sql`select is_financial, financial_as_of from members where id = ${m.id}`;
    expect(row.is_financial).toBe(true);
    expect(row.financial_as_of).not.toBeNull();
    await expect(decideFinancialChange(org.id, chairman, p.id, true, null)).rejects.toMatchObject({ code: "state" });
  });

  it("leaves the record unchanged when a change is rejected", async () => {
    const org = await makeOrg(`mc${Date.now()}`);
    const m = await makeMember(org.id, { is_financial: true });
    const a = await makeStaff(org.id, ["register_officer"]);
    const b = await makeStaff(org.id, ["register_officer"]);
    await requestFinancialChange(org.id, a, m.id, false, "Not on new list", null);
    const [p] = await pendingFinancialChanges(org.id);
    await decideFinancialChange(org.id, b, p.id, false, null);
    const [row] = await sql`select is_financial from members where id = ${m.id}`;
    expect(row.is_financial).toBe(true);
  });
});
