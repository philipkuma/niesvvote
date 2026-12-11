import { describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { formForMember, issueForm, type MemberLite } from "@/lib/nominations";
import {
  checkParties, decideEndorsement, endorsementsForForm, readiness, sendForConfirmation, sponsorRequests, takeBack, uploadNominationFile,
} from "@/lib/submission";
import { devOutbox } from "@/lib/notify";
import { verifyAuditChain } from "@/lib/audit";
import { IN_ISSUANCE, makeMember, niesv } from "./helpers";

const IN_SUBMISSION = new Date("2026-12-10T10:00:00+01:00");
const AFTER_SUBMISSION = new Date("2027-01-06T00:00:01+01:00");
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const PDF = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(64, 2)]);

async function setup(mode: "online" | "download_upload" = "online") {
  const { org, e, positionId } = await niesv();
  const cand = await makeMember(org.id);
  const sp = await makeMember(org.id);
  const co = await makeMember(org.id);
  const ag = await makeMember(org.id, { grade: "Member" });
  let form = await issueForm(org, e, cand, positionId, mode, null, IN_ISSUANCE);
  const data: Record<string, unknown> = {};
  for (const s of e.nomination_form.sections) for (const f of s.fields) data[f.key] = f.type === "checkbox" ? true : f.type === "number" ? "12" : "x";
  Object.assign(data, { sponsor_membership_no: sp.membership_no, cosponsor_membership_no: co.membership_no.toLowerCase(), agent_membership_no: ` ${ag.membership_no}` });
  await sql`update nomination_forms set draft_data = ${sql.json(data as never)}, state = 'draft' where id = ${form.id}`;
  form = (await formForMember(org.id, cand.id, form.id))!;
  return { org, e, cand, sp, co, ag, form };
}

async function uploadAll(s: Awaited<ReturnType<typeof setup>>) {
  for (const spec of (s.e.nomination_form.attachments ?? []).filter((x) => x.required && (!x.modes || x.modes.includes(s.form.mode)))) {
    await uploadNominationFile(s.org, s.e, s.cand, s.form, spec.key, spec.accept === "image" ? PNG : PDF, null);
  }
}

const reload = async (s: { org: { id: string }; cand: MemberLite; form: { id: string } }) => (await formForMember(s.org.id, s.cand.id, s.form.id))!;

describe("sponsor eligibility", () => {
  it("requires Fellows who are financial, with an email, distinct from each other and the candidate", async () => {
    const { org, e } = await niesv();
    const cand = await makeMember(org.id);
    const member = await makeMember(org.id, { grade: "Member" });
    const unfin = await makeMember(org.id, { is_financial: false });
    const noEmail = await makeMember(org.id, { email: null });
    const ok = await makeMember(org.id);
    const check = async (sp: string, co: string, ag = ok.membership_no) =>
      checkParties(org.id, e, cand, { sponsor_membership_no: sp, cosponsor_membership_no: co, agent_membership_no: ag });
    let [s, c] = await check(member.membership_no, unfin.membership_no);
    expect(s.problems.join()).toMatch(/must be a Fellow/);
    expect(c.problems.join()).toMatch(/financial/);
    [s, c] = await check(noEmail.membership_no, "NOPE123");
    expect(s.problems.join()).toMatch(/no email/);
    expect(c.problems.join()).toMatch(/not on the register/);
    [s, c] = await check(cand.membership_no, ok.membership_no);
    expect(s.problems.join()).toMatch(/yourself/);
    [s, c] = await check(ok.membership_no, ok.membership_no);
    expect(c.problems.join()).toMatch(/different people/);
    const [, , a] = await check(ok.membership_no, unfin.membership_no, member.membership_no);
    expect(a.problems).toEqual([]); // an agent need only be on the register
  });
});

describe("submission and confirmation", () => {
  it("submits only when complete, inside the window; both confirmations make it submitted", async () => {
    const s = await setup();
    let r = await readiness(s.org, s.e, s.form, s.cand, IN_SUBMISSION);
    expect(r.ready).toBe(false);
    expect(r.missingFiles.length).toBeGreaterThan(0);
    await expect(sendForConfirmation(s.org, s.e, s.cand, s.form, null, IN_SUBMISSION)).rejects.toMatchObject({ code: "incomplete" });
    await uploadAll(s);
    r = await readiness(s.org, s.e, await reload(s), s.cand, IN_SUBMISSION);
    expect(r.parties.every((p) => p.problems.length === 0)).toBe(true);
    expect(r.ready).toBe(true);
    // The Council resignation letter is optional: ready without it, whatever the candidate says about Council service.
    const [{ n: letters }] = await sql`select count(*)::int n from nomination_files where nomination_form_id = ${s.form.id} and kind = 'council_resignation'`;
    expect(letters).toBe(0);
    expect(r.missingFiles.map((f) => f.key)).not.toContain("council_resignation");
    await expect(sendForConfirmation(s.org, s.e, s.cand, await reload(s), null, AFTER_SUBMISSION)).rejects.toMatchObject({ code: "closed" });

    const before = devOutbox.length;
    await sendForConfirmation(s.org, s.e, s.cand, await reload(s), null, IN_SUBMISSION);
    const sent = devOutbox.slice(before).map((m) => m.to);
    expect(sent).toEqual(expect.arrayContaining([s.sp.email, s.co.email, s.cand.email]));
    let f = await reload(s);
    expect(f.state).toBe("awaiting_sponsors");
    expect(f.locked_data).toMatchObject({ sponsor_membership_no: s.sp.membership_no });
    await expect(uploadNominationFile(s.org, s.e, s.cand, f, "candidate_photo", PNG, null)).rejects.toMatchObject({ code: "locked" });

    const [mine] = await sponsorRequests(s.org.id, s.sp.id);
    expect(mine).toMatchObject({ role: "sponsor", state: "pending" });
    const coReq = (await sponsorRequests(s.org.id, s.co.id))[0];
    await expect(decideEndorsement(s.org, s.e, s.co, mine.id, true, "", null, null, IN_SUBMISSION)).rejects.toMatchObject({ code: "missing" });
    await expect(decideEndorsement(s.org, s.e, s.sp, mine.id, true, "", null, null, AFTER_SUBMISSION)).rejects.toMatchObject({ code: "closed" });

    const one = await decideEndorsement(s.org, s.e, s.sp, mine.id, true, "", "1.2.3.4", "UA", IN_SUBMISSION);
    expect(one.complete).toBe(false);
    await expect(decideEndorsement(s.org, s.e, s.sp, mine.id, true, "", null, null, IN_SUBMISSION)).rejects.toMatchObject({ code: "decided" });
    const two = await decideEndorsement(s.org, s.e, s.co, coReq.id, true, "", null, null, IN_SUBMISSION);
    expect(two.complete).toBe(true);
    f = await reload(s);
    expect(f.state).toBe("submitted");
    expect(f.submission_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(f.submitted_at).toBeTruthy();
    expect(devOutbox.at(-1)!.text).toContain("Nomination received");
    await expect(takeBack(s.org, s.e, s.cand, f, null)).rejects.toMatchObject({ code: "state" });
    expect((await verifyAuditChain()).ok).toBe(true);
  });

  it("a decline returns the form to draft and cancels the other confirmation; resubmitting asks again", async () => {
    const s = await setup();
    await uploadAll(s);
    await sendForConfirmation(s.org, s.e, s.cand, await reload(s), null, IN_SUBMISSION);
    const [sp] = await sponsorRequests(s.org.id, s.sp.id);
    const [co] = await sponsorRequests(s.org.id, s.co.id);
    await decideEndorsement(s.org, s.e, s.sp, sp.id, true, "", null, null, IN_SUBMISSION);
    await expect(decideEndorsement(s.org, s.e, s.co, co.id, false, " ", null, null, IN_SUBMISSION)).rejects.toMatchObject({ code: "reason" });
    await decideEndorsement(s.org, s.e, s.co, co.id, false, "I did not agree to this", null, null, IN_SUBMISSION);
    expect((await reload(s)).state).toBe("draft");
    const ends = await endorsementsForForm(s.form.id);
    expect(ends.map((x) => x.state).sort()).toEqual(["cancelled", "declined"]);
    expect(devOutbox.at(-1)!.text).toContain("I did not agree to this");

    // Name a new co-sponsor and resubmit.
    const co2 = await makeMember(s.org.id);
    const f = await reload(s);
    await sql`update nomination_forms set draft_data = draft_data || ${sql.json({ cosponsor_membership_no: co2.membership_no })} where id = ${f.id}`;
    await sendForConfirmation(s.org, s.e, s.cand, await reload(s), null, IN_SUBMISSION);
    const live = (await endorsementsForForm(s.form.id)).filter((x) => x.state === "pending");
    expect(live.map((x) => x.member_id).sort()).toEqual([s.sp.id, co2.id].sort());
  });

  it("taking the form back cancels requests, including a confirmation already given", async () => {
    const s = await setup();
    await uploadAll(s);
    await sendForConfirmation(s.org, s.e, s.cand, await reload(s), null, IN_SUBMISSION);
    const [sp] = await sponsorRequests(s.org.id, s.sp.id);
    await decideEndorsement(s.org, s.e, s.sp, sp.id, true, "", null, null, IN_SUBMISSION);
    await takeBack(s.org, s.e, s.cand, await reload(s), null);
    expect((await reload(s)).state).toBe("draft");
    expect((await endorsementsForForm(s.form.id)).every((x) => x.state === "cancelled")).toBe(true);
    await expect(decideEndorsement(s.org, s.e, s.sp, sp.id, true, "", null, null, IN_SUBMISSION)).rejects.toMatchObject({ code: "decided" });
  });

  it("refuses a confirmation from a sponsor who is no longer financial", async () => {
    const s = await setup();
    await uploadAll(s);
    await sendForConfirmation(s.org, s.e, s.cand, await reload(s), null, IN_SUBMISSION);
    const [sp] = await sponsorRequests(s.org.id, s.sp.id);
    await expect(decideEndorsement(s.org, s.e, { ...s.sp, is_financial: false }, sp.id, true, "", null, null, IN_SUBMISSION))
      .rejects.toMatchObject({ code: "sponsor_ineligible" });
  });

  it("download-and-upload forms need the signed scan and the three membership numbers only", async () => {
    const s = await setup("download_upload");
    await sql`update nomination_forms set draft_data = ${sql.json({ sponsor_membership_no: s.sp.membership_no, cosponsor_membership_no: s.co.membership_no, agent_membership_no: s.ag.membership_no })} where id = ${s.form.id}`;
    let r = await readiness(s.org, s.e, await reload(s), s.cand, IN_SUBMISSION);
    expect(r.missingFields).toEqual([]);
    expect(r.missingFiles.map((x) => x.key)).toContain("signed_form");
    await expect(uploadNominationFile(s.org, s.e, s.cand, await reload(s), "sponsor_photo", PDF, null)).rejects.toMatchObject({ code: "upload_photo" });
    await uploadAll({ ...s, form: await reload(s) });
    r = await readiness(s.org, s.e, await reload(s), s.cand, IN_SUBMISSION);
    expect(r.ready).toBe(true);
  });
});
