// The ballot list issued to the National Council: every cleared candidate per office, in ballot order
// (alphabetical by surname), with photograph. Built from approved screening decisions only.
import { PDFDocument, StandardFonts, rgb, type PDFImage } from "pdf-lib";
import { sql } from "./db";
import { sha256Hex } from "./crypto";
import type { Election } from "./elections";
import type { Organisation } from "./tenant";
import { listEntries, type ListEntry } from "./screening";
import { getPrivate } from "./storage";
import { stableJson } from "./submission";
import { fmtDateTime } from "./time";

const A4: [number, number] = [595.28, 841.89];
const M = 50;

function colour(hex = "#1F2B66") {
  const n = parseInt(hex.replace("#", ""), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

/** Standard PDF fonts cover Latin-1 only: strip accents and replace anything else so a name never breaks the file. */
const safe = (t: string) => t.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[\u2013\u2014]/g, "-").replace(/[^\x20-\x7e\xa0-\xff]/g, "?");

const surname = (x: ListEntry) => x.candidate.split(" ").at(-1) ?? x.candidate;

export async function ballotEntries(orgId: string, e: Election) {
  const entries = await listEntries(orgId, e, "final");
  return entries.sort((a, b) => a.position.localeCompare(b.position) || surname(a).localeCompare(surname(b)) || a.candidate.localeCompare(b.candidate));
}

export async function ballotListPdf(org: Organisation, e: Election) {
  const entries = await ballotEntries(org.id, e);
  const fingerprint = sha256Hex(stableJson(entries));
  const doc = await PDFDocument.create();
  doc.setTitle(`Ballot list: ${e.title}`);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const brand = colour(org.brand.primary_colour);
  const photos = new Map<string, PDFImage>();
  const files = await sql<{ serial_no: string; storage_key: string; mime: string }[]>`
    select f.serial_no, x.storage_key, x.mime from nomination_files x join nomination_forms f on f.id = x.nomination_form_id
    where f.election_id = ${e.id} and x.kind = 'candidate_photo' and x.superseded_at is null and f.serial_no = any(${entries.map((x) => x.serial_no)})`;
  for (const f of files) {
    try {
      const buf = await getPrivate(f.storage_key);
      photos.set(f.serial_no, f.mime === "image/png" ? await doc.embedPng(buf) : await doc.embedJpg(buf));
    } catch { /* a missing or unreadable photo leaves a blank frame */ }
  }

  let page = doc.addPage(A4);
  let y = A4[1] - M;
  const header = () => {
    page.drawRectangle({ x: 0, y: A4[1] - 8, width: A4[0], height: 8, color: brand });
    page.drawText(safe(org.name), { x: M, y, size: 10, font, color: rgb(0.3, 0.3, 0.35) }); y -= 16;
    page.drawText(safe("Electoral Committee"), { x: M, y, size: 10, font, color: rgb(0.3, 0.3, 0.35) }); y -= 30;
  };
  header();
  page.drawText(safe("Ballot list"), { x: M, y, size: 22, font: bold, color: brand }); y -= 22;
  page.drawText(safe(e.title.slice(0, 90)), { x: M, y, size: 11, font }); y -= 16;
  page.drawText("Candidates in ballot order (alphabetical by surname), as cleared by the Electoral Committee.", { x: M, y, size: 9, font, color: rgb(0.35, 0.35, 0.4) });
  y -= 28;

  let office = "";
  const rowH = 86;
  for (const x of entries) {
    if (y < M + rowH + 40) { page = doc.addPage(A4); y = A4[1] - M; header(); }
    if (x.position !== office) {
      office = x.position;
      page.drawText(safe(office), { x: M, y, size: 14, font: bold, color: brand }); y -= 8;
      page.drawLine({ start: { x: M, y }, end: { x: A4[0] - M, y }, thickness: 0.8, color: brand }); y -= 14;
    }
    const ph = photos.get(x.serial_no);
    const boxW = 60, boxH = 72;
    page.drawRectangle({ x: M, y: y - boxH, width: boxW, height: boxH, borderColor: rgb(0.8, 0.8, 0.85), borderWidth: 0.6 });
    if (ph) {
      const s = Math.min(boxW / ph.width, boxH / ph.height);
      page.drawImage(ph, { x: M + (boxW - ph.width * s) / 2, y: y - boxH + (boxH - ph.height * s) / 2, width: ph.width * s, height: ph.height * s });
    }
    const tx = M + boxW + 16;
    page.drawText(safe(x.candidate), { x: tx, y: y - 16, size: 13, font: bold });
    page.drawText(safe(`Membership no. ${x.membership_no}`), { x: tx, y: y - 32, size: 10, font });
    page.drawText(safe(`Sponsor: ${x.sponsor ?? "-"}`.slice(0, 95)), { x: tx, y: y - 48, size: 9, font, color: rgb(0.3, 0.3, 0.35) });
    page.drawText(safe(`Co-sponsor: ${x.cosponsor ?? "-"}`.slice(0, 95)), { x: tx, y: y - 61, size: 9, font, color: rgb(0.3, 0.3, 0.35) });
    y -= rowH;
  }
  if (!entries.length) page.drawText(safe("No candidate has been cleared."), { x: M, y, size: 11, font });

  const pages = doc.getPages();
  pages.forEach((p, i) => p.drawText(safe(`Generated ${fmtDateTime(new Date(), org.time_zone)} · fingerprint ${fingerprint.slice(0, 16)} · page ${i + 1} of ${pages.length}`),
    { x: M, y: 28, size: 8, font, color: rgb(0.45, 0.45, 0.5) }));
  return { pdf: await doc.save(), fingerprint, count: entries.length };
}
