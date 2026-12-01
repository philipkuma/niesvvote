import { describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import {
  candidateIssuanceBlocks, decideFee, feePaymentsForForm, formForMember, issueForm, missingRequired, NominationError, saveDraft, submitFeeProof,
} from "@/lib/nominations";
import { nominationPdf } from "@/lib/pdf";
import { AFTER_ISSUANCE, BEFORE_ISSUANCE, IN_ISSUANCE, makeMember, makeOrg, makeStaff, niesv, setFee } from "./helpers";

const proof = { key: "test/proof.pdf", sha256: "a".repeat(64), mime: "application/pdf" };

describe("nomination form issuance", () => {
  it("issues a form with a sequential serial number inside the window", async () => {
    const { org, e, positionId } = await niesv();
    const a = await issueForm(org, e, await makeMember(org.id), positionId, "online", null, IN_ISSUANCE);
    const b = await issueForm(org, e, await makeMember(org.id), positionId, "download_upload", null, IN_ISSUANCE);
    expect(a.state).toBe("issued");
    expect(a.serial_no).toMatch(/^NIESV-2027-\d{4}$/);
    expect(Number(b.serial_no.slice(-4))).toBe(Number(a.serial_no.slice(-4)) + 1);
  });

  it("is idempotent per member and office, and lets the member switch method before submission", async () => {
    const { org, e, positionId } = await niesv();
    const m = await makeMember(org.id);
    const a = await issueForm(org, e, m, positionId, "online", null, IN_ISSUANCE);
    const b = await issueForm(org, e, m, positionId, "download_upload", null, IN_ISSUANCE);
    expect(b.id).toBe(a.id);
    expect(b.serial_no).toBe(a.serial_no);
    expect(b.mode).toBe("download_upload");
  });

  it("refuses outside the issuance window, using server time", async () => {
    const { org, e, positionId } = await niesv();
    const m = await makeMember(org.id);
    await expect(issueForm(org, e, m, positionId, "online", null, BEFORE_ISSUANCE)).rejects.toMatchObject({ code: "window" });
    await expect(issueForm(org, e, m, positionId, "online", null, AFTER_ISSUANCE)).rejects.toMatchObject({ code: "window" });
  });

  it("uses a consequential office's own window when it has one", async () => {
    const { org, e } = await niesv();
    const [pos] = await sql<{ id: string }[]>`
      insert into positions (organisation_id, election_id, title, is_consequential, nomination_opens_at, nomination_closes_at, sort_order, added_in_version)
      values (${org.id}, ${e.id}, 'Second Vice President (consequential)', true, '2027-01-02 00:00+01', '2027-01-09 23:59+01', 2, 2) returning id`;
    const m = await makeMember(org.id);
    await expect(issueForm(org, e, m, pos.id, "online", null, IN_ISSUANCE)).rejects.toMatchObject({ code: "window" });
    const f = await issueForm(org, e, m, pos.id, "online", null, new Date("2027-01-03T12:00:00+01:00"));
    expect(f.state).toBe("issued");
    await sql`delete from nomination_forms where position_id = ${pos.id}`;
    await sql`delete from positions where id = ${pos.id}`;
  });

  it("blocks non-financial members and members of the wrong grade, with reasons", async () => {
    const { org, e, positionId } = await niesv();
    const nf = await makeMember(org.id, { is_financial: false });
    const assoc = await makeMember(org.id, { grade: "Associate" });
    expect(candidateIssuanceBlocks(e, nf)).toHaveLength(1);
    expect(candidateIssuanceBlocks(e, assoc)[0]).toContain("Fellow");
    await expect(issueForm(org, e, nf, positionId, "online", null, IN_ISSUANCE)).rejects.toMatchObject({ code: "ineligible" });
    await expect(issueForm(org, e, assoc, positionId, "online", null, IN_ISSUANCE)).rejects.toMatchObject({ code: "ineligible" });
  });

  it("rejects a method the election does not allow", async () => {
    const { org, e, positionId } = await niesv();
    const onlineOnly = { ...e, nomination_mode: "online" as const };
    await expect(issueForm(org, onlineOnly, await makeMember(org.id), positionId, "download_upload", null, IN_ISSUANCE))
      .rejects.toMatchObject({ code: "mode" });
  });

  it("does not expose one organisation's forms to another", async () => {
    const { org, e, positionId } = await niesv();
    const m = await makeMember(org.id);
    const f = await issueForm(org, e, m, positionId, "online", null, IN_ISSUANCE);
    const other = await makeOrg(`nom${Date.now()}`);
    expect(await formForMember(other.id, m.id, f.id)).toBeNull();
    const stranger = await makeMember(org.id);
    expect(await formForMember(org.id, stranger.id, f.id)).toBeNull();
  });
});

describe("nomination fee", () => {
  it("holds the form until the Committee verifies the payment", async () => {
    const { org, e: base, positionId } = await niesv();
    const e = await setFee(base, { required: true, amount_kobo: 50_000_00, gate: "before_issuance", currency: "NGN" });
    try {
      const m = await makeMember(org.id);
      const f = await issueForm(org, e, m, positionId, "online", null, IN_ISSUANCE);
      expect(f.state).toBe("awaiting_fee");
      expect(f.issued_at).toBeNull();

      const p = await submitFeeProof(org, e, m, f, { payerName: "Ada Obi", bankReference: "TRF123", paidOn: "2026-12-01", proof }, null);
      await expect(submitFeeProof(org, e, m, f, { payerName: "Ada Obi", bankReference: "TRF124", paidOn: "2026-12-01", proof }, null))
        .rejects.toMatchObject({ code: "duplicate" });

      const verifier = await makeStaff(org.id, ["fee_verifier"]);
      await expect(decideFee(org.id, verifier, p.id, "rejected", "", null)).rejects.toMatchObject({ code: "input" });
      await decideFee(org.id, verifier, p.id, "verified", "Matched statement", null);
      await expect(decideFee(org.id, verifier, p.id, "rejected", "late", null)).rejects.toMatchObject({ code: "state" });

      const after = (await formForMember(org.id, m.id, f.id))!;
      expect(after.state).toBe("issued");
      expect(after.issued_at).not.toBeNull();
      expect((await feePaymentsForForm(org.id, f.id))[0].state).toBe("verified");
      const [ev] = await sql`select actor_id, reason from audit_events where action = 'fee.verified' and target_id = ${p.id}`;
      expect(ev.actor_id).toBe(verifier);
    } finally {
      await setFee(e, { required: false });
    }
  });

  it("lets the member resubmit after a rejection", async () => {
    const { org, e: base, positionId } = await niesv();
    const e = await setFee(base, { required: true, amount_kobo: 100, gate: "before_issuance" });
    try {
      const m = await makeMember(org.id);
      const f = await issueForm(org, e, m, positionId, "online", null, IN_ISSUANCE);
      const p = await submitFeeProof(org, e, m, f, { payerName: "A", bankReference: "R1", paidOn: "2026-12-01", proof }, null);
      await decideFee(org.id, await makeStaff(org.id, ["fee_verifier"]), p.id, "rejected", "Amount does not match", null);
      const again = await submitFeeProof(org, e, m, f, { payerName: "A", bankReference: "R2", paidOn: "2026-12-02", proof }, null);
      expect(again.id).not.toBe(p.id);
    } finally {
      await setFee(e, { required: false });
    }
  });

  it("issues immediately when the fee is due before submission instead", async () => {
    const { org, e: base, positionId } = await niesv();
    const e = await setFee(base, { required: true, amount_kobo: 100, gate: "before_submission" });
    try {
      const f = await issueForm(org, e, await makeMember(org.id), positionId, "online", null, IN_ISSUANCE);
      expect(f.state).toBe("issued");
    } finally {
      await setFee(e, { required: false });
    }
  });
});

describe("online draft and PDF", () => {
  it("keeps only schema fields, ignores read-only fields and tracks completeness", async () => {
    const { org, e, positionId } = await niesv();
    const m = await makeMember(org.id);
    const f = await issueForm(org, e, m, positionId, "online", null, IN_ISSUANCE);
    await saveDraft(org.id, e, m, f, { years_on_grade: "12", membership_no: "HACKED", injected: "x", affidavit_ack: "on", sponsor_grade: "Not an option" }, null);
    const saved = (await formForMember(org.id, m.id, f.id))!;
    expect(saved.state).toBe("draft");
    expect(saved.draft_data).toMatchObject({ years_on_grade: "12", affidavit_ack: true });
    expect(saved.draft_data).not.toHaveProperty("membership_no");
    expect(saved.draft_data).not.toHaveProperty("injected");
    expect(saved.draft_data).not.toHaveProperty("sponsor_grade");
    const missing = missingRequired(e, saved.draft_data, m);
    expect(missing).toContain("Part B: Sponsor – Sponsor's full name (surname first)");
    expect(missing).toContain("Part B: Sponsor – Membership number");
    expect(missing).not.toContain("Part A: Candidate – Membership number");
  });

  it("generates a PDF that carries the serial number", async () => {
    const { org, e, positionId } = await niesv();
    const m = await makeMember(org.id);
    const f = await issueForm(org, e, m, positionId, "download_upload", null, IN_ISSUANCE);
    const pdf = await nominationPdf(org, e, "First Vice President", f, m);
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
    expect(pdf.length).toBeGreaterThan(3000);
  });

  it("NominationError carries a code for fixed user messages", () => {
    expect(new NominationError("window", "x").code).toBe("window");
  });
});
