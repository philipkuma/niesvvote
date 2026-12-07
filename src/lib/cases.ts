// Claims and counterclaims. The NIESV guidelines say these are sent to the Committee by email only,
// so the Committee logs each one here with its evidence, and records a ruling that a second person approves.
import { sql } from "./db";
import { audit } from "./audit";
import { putPrivate } from "./storage";
import type { Election } from "./elections";
import type { Organisation } from "./tenant";

export type Case = {
  id: string; case_no: string; kind: "claim" | "counterclaim"; received_via: string; received_at: Date; claimant_name: string;
  claimant_member_id: string | null; claimant_contact: string | null; nomination_form_id: string | null; related_case_id: string | null;
  subject: string; summary: string; state: "open" | "ruling_proposed" | "ruled" | "withdrawn";
  ruling_outcome: string | null; ruling: string | null; ruled_by: string | null; ruled_at: Date | null; approved_by: string | null; approved_at: Date | null;
  owner_override: boolean; logged_by: string; created_at: Date;
};

export const OUTCOMES: Record<string, string> = { upheld: "Upheld", partly_upheld: "Partly upheld", dismissed: "Dismissed", struck_out: "Struck out" };

export class CaseError extends Error {}

export async function logCase(org: Organisation, e: Election, staffId: string, input: {
  kind: string; receivedVia: string; receivedAt: Date; claimantName: string; claimantNo: string; claimantContact: string;
  nominationFormId: string; relatedCaseId: string; subject: string; summary: string;
}, ip: string | null) {
  if (input.kind !== "claim" && input.kind !== "counterclaim") throw new CaseError("Choose claim or counterclaim.");
  if (!["email", "letter", "portal"].includes(input.receivedVia)) throw new CaseError("Choose how it was received.");
  if (!input.claimantName.trim() || !input.subject.trim() || !input.summary.trim()) throw new CaseError("Enter the claimant, subject and summary.");
  if (Number.isNaN(input.receivedAt.getTime()) || input.receivedAt > new Date()) throw new CaseError("Enter when it was received.");
  if (input.kind === "counterclaim" && !input.relatedCaseId) throw new CaseError("A counterclaim must be linked to the claim it answers.");
  const uuid = (v: string) => (/^[0-9a-f-]{36}$/i.test(v) ? v : null);
  return sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${`cases:${e.id}`}))`;
    const [{ n }] = await tx<{ n: number }[]>`select count(*)::int + 1 as n from cases where election_id = ${e.id}`;
    const year = e.slug.match(/20\d\d/)?.[0] ?? new Date().getFullYear().toString();
    const caseNo = `${org.short_name}-C-${year}-${String(n).padStart(3, "0")}`;
    const claimant = input.claimantNo.trim()
      ? (await tx<{ id: string }[]>`select id from members where organisation_id = ${org.id} and upper(replace(membership_no, ' ', '')) = ${input.claimantNo.toUpperCase().replace(/\s+/g, "")}`)[0]
      : undefined;
    if (input.claimantNo.trim() && !claimant) throw new CaseError(`${input.claimantNo.trim()} is not on the register. Leave the membership number blank if the claimant is not a member.`);
    const formId = uuid(input.nominationFormId);
    if (formId) {
      const [f] = await tx`select 1 from nomination_forms where id = ${formId} and election_id = ${e.id}`;
      if (!f) throw new CaseError("Choose the candidate the case concerns.");
    }
    const relId = uuid(input.relatedCaseId);
    if (relId) {
      const [c] = await tx`select 1 from cases where id = ${relId} and election_id = ${e.id}`;
      if (!c) throw new CaseError("The linked claim was not found.");
    }
    const [c] = await tx<{ id: string }[]>`
      insert into cases (organisation_id, election_id, case_no, kind, received_via, received_at, claimant_name, claimant_member_id, claimant_contact,
        nomination_form_id, related_case_id, subject, summary, logged_by)
      values (${org.id}, ${e.id}, ${caseNo}, ${input.kind}, ${input.receivedVia}, ${input.receivedAt}, ${input.claimantName.trim().slice(0, 200)}, ${claimant?.id ?? null},
        ${input.claimantContact.trim().slice(0, 200) || null}, ${formId}, ${relId}, ${input.subject.trim().slice(0, 200)}, ${input.summary.trim().slice(0, 5000)}, ${staffId})
      returning id`;
    await audit({ organisationId: org.id, electionId: e.id, actorType: "staff", actorId: staffId, action: "case.logged", targetType: "case", targetId: c.id,
      detail: { case_no: caseNo, kind: input.kind, received_via: input.receivedVia, received_at: input.receivedAt.toISOString(), nomination_form_id: formId, related_case_id: relId }, ip }, tx);
    return { id: c.id, caseNo };
  });
}

export async function addCaseFile(orgId: string, electionId: string, staffId: string, caseId: string, label: string, buf: Buffer, ip: string | null) {
  if (!label.trim()) throw new CaseError("Describe the document.");
  const [c] = await sql<Case[]>`select * from cases where id = ${caseId} and organisation_id = ${orgId}`;
  if (!c) throw new CaseError("Case not found.");
  if (c.state === "ruled" || c.state === "withdrawn") throw new CaseError("This case is closed.");
  const s = await putPrivate(orgId, "case-files", buf);
  await sql.begin(async (tx) => {
    const [f] = await tx<{ id: string }[]>`insert into case_files (organisation_id, case_id, label, storage_key, sha256, mime, size_bytes, uploaded_by)
      values (${orgId}, ${caseId}, ${label.trim().slice(0, 200)}, ${s.key}, ${s.sha256}, ${s.mime}, ${s.size}, ${staffId}) returning id`;
    await audit({ organisationId: orgId, electionId, actorType: "staff", actorId: staffId, action: "case.file_added", targetType: "case", targetId: caseId,
      detail: { file_id: f.id, label: label.trim(), sha256: s.sha256, size: s.size }, ip }, tx);
  });
}

export async function proposeRuling(orgId: string, electionId: string, staffId: string, caseId: string, outcome: string, ruling: string, ip: string | null) {
  if (!OUTCOMES[outcome]) throw new CaseError("Choose the outcome.");
  if (!ruling.trim()) throw new CaseError("Write the ruling and its reasons.");
  await sql.begin(async (tx) => {
    const [c] = await tx`update cases set state = 'ruling_proposed', ruling_outcome = ${outcome}, ruling = ${ruling.trim().slice(0, 8000)}, ruled_by = ${staffId}, ruled_at = now()
      where id = ${caseId} and organisation_id = ${orgId} and state = 'open' returning id`;
    if (!c) throw new CaseError("A ruling can only be proposed on an open case.");
    await audit({ organisationId: orgId, electionId, actorType: "staff", actorId: staffId, action: "case.ruling_proposed", targetType: "case", targetId: caseId,
      detail: { outcome }, ip }, tx);
  });
}

export async function decideRuling(orgId: string, electionId: string, staffId: string, caseId: string, approve: boolean, note: string, owner: boolean, ip: string | null) {
  if (!approve && !note.trim()) throw new CaseError("Say why you are sending the ruling back.");
  await sql.begin(async (tx) => {
    const [c] = await tx<Case[]>`select * from cases where id = ${caseId} and organisation_id = ${orgId} for update`;
    if (!c || c.state !== "ruling_proposed") throw new CaseError("This case has no ruling waiting for approval.");
    const self = c.ruled_by === staffId;
    if (self && !owner) throw new CaseError("Another Committee member must approve your ruling.");
    if (approve) await tx`update cases set state = 'ruled', approved_by = ${staffId}, approved_at = now(), owner_override = ${self} where id = ${c.id}`;
    else await tx`update cases set state = 'open', ruling_outcome = null, ruling = null, ruled_by = null, ruled_at = null where id = ${c.id}`;
    await audit({ organisationId: orgId, electionId, actorType: "staff", actorId: staffId, action: approve ? "case.ruled" : "case.ruling_returned", targetType: "case", targetId: c.id,
      reason: note.trim() || null, detail: { outcome: c.ruling_outcome, ...(self && approve ? { owner_override: true } : {}) }, ip }, tx);
  });
}

export async function withdrawCase(orgId: string, electionId: string, staffId: string, caseId: string, reason: string, ip: string | null) {
  if (!reason.trim()) throw new CaseError("Give the reason, for example the claimant's email withdrawing it.");
  await sql.begin(async (tx) => {
    const [c] = await tx`update cases set state = 'withdrawn' where id = ${caseId} and organisation_id = ${orgId} and state in ('open','ruling_proposed') returning id`;
    if (!c) throw new CaseError("Only an open case can be withdrawn.");
    await audit({ organisationId: orgId, electionId, actorType: "staff", actorId: staffId, action: "case.withdrawn", targetType: "case", targetId: caseId, reason: reason.trim(), ip }, tx);
  });
}

export async function caseRows(orgId: string, electionId: string) {
  return sql<(Case & { candidate: string | null; serial_no: string | null; related_no: string | null; files: number })[]>`
    select c.*, concat_ws(' ', m.title, nullif(m.first_name, '-'), m.last_name) as candidate, f.serial_no, r.case_no as related_no,
      (select count(*)::int from case_files x where x.case_id = c.id) as files
    from cases c left join nomination_forms f on f.id = c.nomination_form_id left join members m on m.id = f.member_id
    left join cases r on r.id = c.related_case_id
    where c.organisation_id = ${orgId} and c.election_id = ${electionId} order by c.received_at desc`;
}

export async function caseById(orgId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [c] = await sql<(Case & { candidate: string | null; serial_no: string | null; related_no: string | null; logger: string; ruler: string | null; approver: string | null })[]>`
    select c.*, concat_ws(' ', m.title, nullif(m.first_name, '-'), m.last_name) as candidate, f.serial_no, r.case_no as related_no,
      a.full_name as logger, b.full_name as ruler, d.full_name as approver
    from cases c left join nomination_forms f on f.id = c.nomination_form_id left join members m on m.id = f.member_id
    left join cases r on r.id = c.related_case_id join staff_users a on a.id = c.logged_by
    left join staff_users b on b.id = c.ruled_by left join staff_users d on d.id = c.approved_by
    where c.id = ${id} and c.organisation_id = ${orgId}`;
  return c ?? null;
}

export async function caseFiles(caseId: string) {
  return sql<{ id: string; label: string; sha256: string; mime: string; size_bytes: number; uploaded_at: Date }[]>`
    select id, label, sha256, mime, size_bytes, uploaded_at from case_files where case_id = ${caseId} order by uploaded_at`;
}
