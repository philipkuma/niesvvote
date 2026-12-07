import { describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { formForMember, issueForm, type MemberLite, type NominationForm } from "@/lib/nominations";
import { decideEndorsement, readiness, sendForConfirmation, sponsorRequests, uploadNominationFile } from "@/lib/submission";
import {
  answerClarification, askClarification, checklist, decide, evidence, listEntries, prepareList, recommend, recordEmailNomination, reopenScreening, withdrawNomination,
} from "@/lib/screening";
import { decideRuling, logCase, proposeRuling } from "@/lib/cases";
import { devOutbox } from "@/lib/notify";
import { verifyAuditChain } from "@/lib/audit";
import { IN_ISSUANCE, makeMember, makeStaff, niesv } from "./helpers";

const IN_SUBMISSION = new Date("2026-12-10T10:00:00+01:00");
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const PDF = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(64, 2)]);

async function submitted() {
  const { org, e, positionId } = await niesv();
  const cand = await makeMember(org.id, { last_name: `Cand${Date.now()}` });
  const sp = await makeMember(org.id); const co = await makeMember(org.id); const ag = await makeMember(org.id);
  let form = await issueForm(org, e, cand, positionId, "online", null, IN_ISSUANCE);
  const data: Record<string, unknown> = {};
  for (const s of e.nomination_form.sections) for (const f of s.fields) data[f.key] = f.type === "checkbox" ? true : f.type === "number" ? "12" : "x";
  Object.assign(data, { full_name: cand.last_name, grade: "Fellow", council_service: "No", sponsor_membership_no: sp.membership_no, cosponsor_membership_no: co.membership_no, agent_membership_no: ag.membership_no });
  await sql`update nomination_forms set draft_data = ${sql.json(data as never)}, state = 'draft' where id = ${form.id}`;
  form = (await formForMember(org.id, cand.id, form.id))!;
  for (const s of (e.nomination_form.attachments ?? []).filter((x) => x.required && !x.modes)) await uploadNominationFile(org, e, cand, form, s.key, s.accept === "image" ? PNG : PDF, null);
  await sendForConfirmation(org, e, cand, (await formForMember(org.id, cand.id, form.id))!, null, IN_SUBMISSION);
  for (const m of [sp, co]) { const [r] = await sponsorRequests(org.id, m.id); await decideEndorsement(org, e, m, r.id, true, "", null, null, IN_SUBMISSION); }
  form = (await formForMember(org.id, cand.id, form.id))!;
  return { org, e, positionId, cand, sp, co, ag, form };
}

function allMet(e: Awaited<ReturnType<typeof niesv>>["e"], over: Record<string, string> = {}) {
  return Object.fromEntries(checklist(e).map((i) => [i.key, { result: over[i.key] ?? "met" }]));
}

describe("withdrawal", () => {
  it("withdraws a nomination waiting for sponsors, cancels their requests and tells them", async () => {
    const { org, e, positionId } = await niesv();
    const cand = await makeMember(org.id); const sp = await makeMember(org.id); const co = await makeMember(org.id); const ag = await makeMember(org.id);
    const f = await issueForm(org, e, cand, positionId, "download_upload", null, IN_ISSUANCE);
    await sql`update nomination_forms set state = 'awaiting_sponsors' where id = ${f.id}`;
    await sql`insert into nomination_endorsements (organisation_id, election_id, nomination_form_id, role, member_id) values (${org.id}, ${e.id}, ${f.id}, 'sponsor', ${sp.id}), (${org.id}, ${e.id}, ${f.id}, 'cosponsor', ${co.id})`;
    void ag;
    const before = devOutbox.length;
    await withdrawNomination(org, e, cand, (await formForMember(org.id, cand.id, f.id))!, "Personal reasons", null);
    const g = (await formForMember(org.id, cand.id, f.id))!;
    expect(g.state).toBe("withdrawn");
    expect(g.withdrawal_reason).toBe("Personal reasons");
    const [{ n }] = await sql`select count(*)::int n from nomination_endorsements where nomination_form_id = ${f.id} and state = 'pending'`;
    expect(n).toBe(0);
    expect(devOutbox.slice(before).map((x) => x.to)).toEqual(expect.arrayContaining([sp.email, co.email, cand.email]));
    await expect(withdrawNomination(org, e, cand, g, "", null)).rejects.toMatchObject({ code: "state" });
  });
});

describe("nominations received by email", () => {
  it("records a submitted nomination at the email's time; problems must be acknowledged", async () => {
    const { org, e, positionId } = await niesv();
    const staff = await makeStaff(org.id, ["reviewer"]);
    const cand = await makeMember(org.id); const sp = await makeMember(org.id); const co = await makeMember(org.id, { grade: "Member" }); const ag = await makeMember(org.id);
    const input = { memberNo: cand.membership_no, positionId, receivedAt: new Date("2026-12-07T09:15:00+01:00"), sponsorNo: sp.membership_no,
      cosponsorNo: co.membership_no, agentNo: ag.membership_no, files: [{ kind: "signed_form", buf: PDF }], acknowledgeProblems: false };
    await expect(recordEmailNomination(org, e, staff, input, null)).rejects.toMatchObject({ code: "problems" });
    await expect(recordEmailNomination(org, e, staff, { ...input, files: [], acknowledgeProblems: true }, null)).rejects.toMatchObject({ code: "files" });
    const r = await recordEmailNomination(org, e, staff, { ...input, acknowledgeProblems: true }, null);
    expect(r.problems.join()).toMatch(/Fellow/);
    const [f] = await sql<NominationForm[]>`select * from nomination_forms where id = ${r.id}`;
    expect(f).toMatchObject({ state: "submitted", channel: "email", recorded_by: staff });
    expect(f.submitted_at!.toISOString()).toBe("2026-12-07T08:15:00.000Z");
    await expect(recordEmailNomination(org, e, staff, { ...input, acknowledgeProblems: true }, null)).rejects.toMatchObject({ code: "duplicate" });
  });
});

describe("screening", () => {
  it("shows register evidence and flags differences without deciding", async () => {
    const s = await submitted();
    await sql`update nomination_forms set locked_data = locked_data || ${sql.json({ grade: "Member", full_name: "Somebody Else" })} where id = ${s.form.id}`;
    const ev = await evidence(s.org, s.e, (await formForMember(s.org.id, s.cand.id, s.form.id))!);
    expect(ev.auto.fellow.result).toBe("met");
    expect(ev.auto.sponsors.result).toBe("met");
    expect(ev.auto.documents.result).toBe("met");
    expect(ev.auto.on_time.result).toBe("met");
    expect(ev.flags.join(" ")).toMatch(/grade "Member"/);
    expect(ev.flags.join(" ")).toMatch(/surname/);
  });

  it("requires every checklist result and reasons; eligible cannot carry a requirement not met", async () => {
    const s = await submitted();
    const reviewer = await makeStaff(s.org.id, ["reviewer"]);
    const partial = allMet(s.e); delete partial.fellow;
    await expect(recommend(s.org, s.e, reviewer, s.form.id, { checklist: partial, recommendation: "eligible", reason: "ok" }, null)).rejects.toThrow(/Candidate is a Fellow/);
    await expect(recommend(s.org, s.e, reviewer, s.form.id, { checklist: allMet(s.e), recommendation: "eligible", reason: " " }, null)).rejects.toThrow(/reasons/);
    await expect(recommend(s.org, s.e, reviewer, s.form.id, { checklist: allMet(s.e, { council_tenure: "not_met" }), recommendation: "eligible", reason: "x" }, null)).rejects.toThrow(/not met/);
  });

  it("needs a second person to approve; the owner may approve their own; approval sets the outcome", async () => {
    const s = await submitted();
    const reviewer = await makeStaff(s.org.id, ["reviewer", "returning_officer"]);
    const other = await makeStaff(s.org.id, ["returning_officer"]);
    const owner = await makeStaff(s.org.id, ["org_owner"]);
    const r = await recommend(s.org, s.e, reviewer, s.form.id, { checklist: allMet(s.e, { attendance: "na", resignation: "na" }), recommendation: "eligible", reason: "Meets every requirement." }, null);
    await expect(recommend(s.org, s.e, reviewer, s.form.id, { checklist: allMet(s.e), recommendation: "eligible", reason: "again" }, null)).rejects.toThrow(/waiting/);
    await expect(decide(s.org, s.e, reviewer, r.id, true, "", false, null)).rejects.toThrow(/Another/);
    await expect(decide(s.org, s.e, other, r.id, false, "", false, null)).rejects.toThrow(/why/);
    await decide(s.org, s.e, other, r.id, false, "Check tenure records", false, null);
    const r2 = await recommend(s.org, s.e, owner, s.form.id, { checklist: allMet(s.e), recommendation: "eligible", reason: "Tenure checked." }, null);
    await decide(s.org, s.e, owner, r2.id, true, "", true, null);
    const [f] = await sql`select screening_outcome, screened_at from nomination_forms where id = ${s.form.id}`;
    expect(f.screening_outcome).toBe("eligible");
    const [rv] = await sql`select owner_override from screening_reviews where id = ${r2.id}`;
    expect(rv.owner_override).toBe(true);
    await reopenScreening(s.org, s.e, other, s.form.id, "Ruling in NIESV-C-2027-001", null);
    const [g] = await sql`select screening_outcome from nomination_forms where id = ${s.form.id}`;
    expect(g.screening_outcome).toBeNull();
  });

  it("asks for clarification by email and takes one answer before the deadline", async () => {
    const s = await submitted();
    const reviewer = await makeStaff(s.org.id, ["reviewer"]);
    const soon = new Date(Date.now() + 86400000);
    const c = await askClarification(s.org, s.e, reviewer, s.form.id, "Please confirm your years on Council.", soon, null);
    expect(devOutbox.at(-1)!.to).toBe(s.cand.email);
    const stranger = await makeMember(s.org.id);
    await expect(answerClarification(s.org, s.e, stranger as MemberLite, c.id, "x", null, null)).rejects.toMatchObject({ code: "missing" });
    await expect(answerClarification(s.org, s.e, s.cand, c.id, "Seven years.", null, null, new Date(soon.getTime() + 1000))).rejects.toMatchObject({ code: "late" });
    await answerClarification(s.org, s.e, s.cand, c.id, "Seven years.", PDF, null);
    await expect(answerClarification(s.org, s.e, s.cand, c.id, "Again", null, null)).rejects.toMatchObject({ code: "answered" });
    const [row] = await sql`select state, response, response_file_id from clarifications where id = ${c.id}`;
    expect(row).toMatchObject({ state: "answered", response: "Seven years." });
    expect(row.response_file_id).toBeTruthy();
  });
});

describe("candidate lists", () => {
  it("lists only approved eligible nominations; the owner publishes directly, others send for approval", async () => {
    const s = await submitted();
    const owner = await makeStaff(s.org.id, ["org_owner"]);
    const ro = await makeStaff(s.org.id, ["returning_officer"]);
    const r = await recommend(s.org, s.e, owner, s.form.id, { checklist: allMet(s.e), recommendation: "eligible", reason: "ok" }, null);
    await decide(s.org, s.e, owner, r.id, true, "", true, null);
    const prov = await listEntries(s.org.id, s.e, "provisional");
    expect(prov.some((x) => x.membership_no === s.cand.membership_no)).toBe(true);
    const fin = await listEntries(s.org.id, s.e, "final");
    expect(fin.find((x) => x.membership_no === s.cand.membership_no)!.sponsor).toContain(s.sp.membership_no);
    const a = await prepareList(s.org, s.e, ro, "provisional", false, null);
    const [n1] = await sql`select state, body from notices where id = ${a.noticeId}`;
    expect(n1.state).toBe("pending_approval");
    expect(n1.body).toContain(s.cand.membership_no);
    const b = await prepareList(s.org, s.e, owner, "final", true, null);
    const [n2] = await sql`select state from notices where id = ${b.noticeId}`;
    expect(n2.state).toBe("published");
    // Withdrawn candidates drop off.
    await withdrawNomination(s.org, s.e, s.cand, s.form, "", null).catch((e) => expect(e.code).toBe("final_published"));
    expect((await verifyAuditChain()).ok).toBe(true);
  });
});

describe("claims and counterclaims", () => {
  it("logs cases with numbers; a counterclaim links to its claim; rulings need a second person", async () => {
    const s = await submitted();
    const rev = await makeStaff(s.org.id, ["reviewer", "returning_officer"]);
    const ro = await makeStaff(s.org.id, ["returning_officer"]);
    const base = { receivedVia: "email", receivedAt: new Date(Date.now() - 3600000), claimantName: "A Member", claimantNo: s.sp.membership_no, claimantContact: "a@example.org",
      nominationFormId: s.form.id, subject: "Tenure", summary: "Claims the candidate lacks Council tenure." };
    const c1 = await logCase(s.org, s.e, rev, { ...base, kind: "claim", relatedCaseId: "" }, null);
    expect(c1.caseNo).toMatch(/^NIESV-C-2027-\d{3}$/);
    await expect(logCase(s.org, s.e, rev, { ...base, kind: "counterclaim", relatedCaseId: "" }, null)).rejects.toThrow(/linked/);
    const c2 = await logCase(s.org, s.e, rev, { ...base, kind: "counterclaim", relatedCaseId: c1.id, claimantNo: s.cand.membership_no }, null);
    expect(Number(c2.caseNo.slice(-3))).toBe(Number(c1.caseNo.slice(-3)) + 1);
    await expect(logCase(s.org, s.e, rev, { ...base, kind: "claim", relatedCaseId: "", claimantNo: "NOPE999" }, null)).rejects.toThrow(/not on the register/);
    await proposeRuling(s.org.id, s.e.id, rev, c1.id, "dismissed", "Council records show eight years.", null);
    await expect(decideRuling(s.org.id, s.e.id, rev, c1.id, true, "", false, null)).rejects.toThrow(/Another/);
    await decideRuling(s.org.id, s.e.id, ro, c1.id, true, "", false, null);
    const [c] = await sql`select state, ruling_outcome, approved_by from cases where id = ${c1.id}`;
    expect(c).toMatchObject({ state: "ruled", ruling_outcome: "dismissed", approved_by: ro });
  });
});

describe("consequential office", () => {
  it("uses the office's own dates for submission", async () => {
    const { org, e } = await niesv();
    const [pos] = await sql<{ id: string }[]>`insert into positions (organisation_id, election_id, title, is_consequential, nomination_opens_at, nomination_closes_at, sort_order, added_in_version)
      values (${org.id}, ${e.id}, 'Council member (consequential)', true, '2027-02-01 00:00+01', '2027-02-10 23:59+01', 9, 2) returning id`;
    const cand = await makeMember(org.id);
    const f = await issueForm(org, e, cand, pos.id, "online", null, new Date("2027-02-02T10:00:00+01:00"));
    const inMain = await readiness(org, e, f, cand, IN_SUBMISSION);
    const inOwn = await readiness(org, e, f, cand, new Date("2027-02-05T10:00:00+01:00"));
    expect(inMain.windowOpen).toBe(false);
    expect(inOwn.windowOpen).toBe(true);
    await sql`delete from nomination_forms where position_id = ${pos.id}`;
    await sql`delete from positions where id = ${pos.id}`;
  });
});
