import { sql, type Tx } from "./db";
import { phaseStatus, type PhaseStatus } from "./time";

export type FeeConfig = {
  required: boolean;
  amount_kobo?: number;
  currency?: string;
  gate?: "before_issuance" | "before_submission";
  bank?: { name?: string; account_name?: string; account_number?: string };
  instructions?: string;
};

export type FormField = {
  key: string; label: string; type: "text" | "textarea" | "number" | "email" | "tel" | "date" | "select" | "checkbox";
  required?: boolean; options?: string[]; prefill?: string; readonly?: boolean;
};
export type FormSection = { key: string; title: string; note?: string; fields: FormField[] };

/** A document the candidate uploads before submitting. `modes` limits it to one nomination method. */
export type FileSpec = {
  key: string; label: string; hint?: string; accept: "image" | "document"; required?: boolean;
  modes?: Array<"online" | "download_upload">;
};

export type Election = {
  id: string; organisation_id: string; slug: string; title: string; description: string | null; status: string;
  nomination_mode: "online" | "download_upload" | "both";
  fee: FeeConfig;
  candidate_eligibility: { must_be_financial?: boolean; grades?: string[] };
  financial_cutoff_at?: Date | null; register_publication?: "self_check" | "members" | "public";
  nomination_form: { sections: FormSection[]; attachments?: FileSpec[]; sponsor_eligibility?: { grades?: string[]; must_be_financial?: boolean } };
};

export type Phase = {
  id: string; code: string; label: string; starts_at: Date | null; ends_at: Date | null;
  date_note: string | null; sort_order: number; status: PhaseStatus;
};

export type Position = {
  id: string; title: string; description: string | null; seats: number; is_consequential: boolean;
  is_open_for_nomination: boolean; nomination_opens_at: Date | null; nomination_closes_at: Date | null;
};

/** The organisation's current election: the most recent one that is not archived. */
export async function currentElection(orgId: string, tx: Tx = sql): Promise<Election | null> {
  const [e] = await tx<Election[]>`
    select id, organisation_id, slug, title, description, status, nomination_mode, fee, candidate_eligibility, nomination_form, financial_cutoff_at, register_publication
    from elections where organisation_id = ${orgId} and status <> 'archived'
    order by created_at desc limit 1`;
  return e ?? null;
}

export async function electionById(orgId: string, id: string, tx: Tx = sql): Promise<Election | null> {
  const [e] = await tx<Election[]>`
    select id, organisation_id, slug, title, description, status, nomination_mode, fee, candidate_eligibility, nomination_form, financial_cutoff_at, register_publication
    from elections where organisation_id = ${orgId} and id = ${id}`;
  return e ?? null;
}

export async function phases(orgId: string, electionId: string, now = new Date(), tx: Tx = sql): Promise<Phase[]> {
  const rows = await tx<Omit<Phase, "status">[]>`
    select id, code, label, starts_at, ends_at, date_note, sort_order from election_phases
    where organisation_id = ${orgId} and election_id = ${electionId} and is_public order by sort_order`;
  return rows.map((p) => ({ ...p, status: phaseStatus(p.starts_at, p.ends_at, now) }));
}

export async function positions(orgId: string, electionId: string, tx: Tx = sql): Promise<Position[]> {
  return tx<Position[]>`
    select id, title, description, seats, is_consequential, is_open_for_nomination, nomination_opens_at, nomination_closes_at
    from positions where organisation_id = ${orgId} and election_id = ${electionId} order by sort_order, created_at`;
}

/** Window in which forms may be issued for a position. Per-position dates override the phase (consequential offices). */
export function issuanceWindow(pos: Position, ph: Phase[]): { opens: Date | null; closes: Date | null } {
  if (pos.nomination_opens_at && pos.nomination_closes_at) return { opens: pos.nomination_opens_at, closes: pos.nomination_closes_at };
  const p = ph.find((x) => x.code === "nomination_issuance");
  return { opens: p?.starts_at ?? null, closes: p?.ends_at ?? null };
}

/** Window in which an issued form can be edited online or downloaded: from issuance until submission closes. */
export function draftingCloses(pos: Position, ph: Phase[]): Date | null {
  if (pos.is_consequential && pos.nomination_closes_at) return pos.nomination_closes_at;
  const sub = ph.find((x) => x.code === "nomination_submission");
  return sub?.ends_at ?? pos.nomination_closes_at ?? null;
}

/** After the financial-status cut-off no member's financial status changes except by a register exception. */
export async function financialCutoff(orgId: string, tx: Tx = sql): Promise<Date | null> {
  const [r] = await tx<{ c: Date | null }[]>`select financial_cutoff_at as c from elections where organisation_id = ${orgId} and status <> 'archived' order by created_at desc limit 1`;
  return r?.c ?? null;
}
