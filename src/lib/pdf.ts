// Generates the pre-filled nomination form PDF for the download-and-upload mode.
// Every page carries the serial number so a copied form is traceable.
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import type { Election, FormField } from "./elections";
import { prefillValue, type MemberLite, type NominationForm } from "./nominations";
import type { Organisation } from "./tenant";

/** Standard PDF fonts cover Latin-1 only: strip accents (e.g. Yoruba tone marks) and replace anything else. */
export const safe = (t: string) => t.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"')
  .replace(/[\u2013\u2014]/g, "-").replace(/[^\x20-\x7e\xa0-\xff]/g, "?");

const A4: [number, number] = [595.28, 841.89];
const M = 50;

function hexToRgb(hex = "#0B5D3B") {
  const n = parseInt(hex.replace("#", ""), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    const t = line ? `${line} ${w}` : w;
    if (font.widthOfTextAtSize(safe(t), size) > width && line) { lines.push(line); line = w; } else line = t;
  }
  if (line) lines.push(line);
  return lines;
}

export async function nominationPdf(org: Organisation, e: Election, positionTitle: string, form: NominationForm, m: MemberLite) {
  const doc = await PDFDocument.create();
  doc.setTitle(`Nomination form ${form.serial_no}`);
  doc.setAuthor(`${org.short_name} Electoral Committee`);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const brand = hexToRgb(org.brand?.primary_colour);
  const W = A4[0] - 2 * M;

  let page: PDFPage = doc.addPage(A4);
  let y = A4[1] - M;
  const pages: PDFPage[] = [page];

  const newPage = () => { page = doc.addPage(A4); pages.push(page); y = A4[1] - M - 20; };
  const ensure = (h: number) => { if (y - h < M + 30) newPage(); };
  const text = (t: string, opts: { size?: number; f?: PDFFont; color?: ReturnType<typeof rgb>; gap?: number } = {}) => {
    const size = opts.size ?? 10;
    for (const line of wrap(t, opts.f ?? font, size, W)) {
      ensure(size + 4);
      page.drawText(safe(line), { x: M, y: y - size, size, font: opts.f ?? font, color: opts.color ?? rgb(0.1, 0.1, 0.1) });
      y -= size + 4;
    }
    y -= opts.gap ?? 0;
  };
  const fieldBox = (f: FormField) => {
    const value = f.prefill ? prefillValue(f.prefill, m) : "";
    if (f.type === "checkbox") {
      const lines = wrap(f.label, font, 10, W - 24);
      ensure(lines.length * 14 + 8);
      page.drawRectangle({ x: M, y: y - 12, width: 11, height: 11, borderColor: rgb(0.2, 0.2, 0.2), borderWidth: 1 });
      lines.forEach((l, i) => page.drawText(safe(l), { x: M + 20, y: y - 10 - i * 14, size: 10, font }));
      y -= lines.length * 14 + 8;
      return;
    }
    const h = f.type === "textarea" ? 60 : 22;
    const labelLines = wrap(f.label + (f.required ? " *" : ""), bold, 9, W);
    ensure(h + 8 + labelLines.length * 12);
    labelLines.forEach((l, i) => page.drawText(safe(l), { x: M, y: y - 10 - i * 12, size: 9, font: bold, color: rgb(0.25, 0.25, 0.25) }));
    y -= 2 + labelLines.length * 12;
    page.drawRectangle({ x: M, y: y - h, width: W, height: h, borderColor: rgb(0.6, 0.6, 0.6), borderWidth: 0.75 });
    if (value) page.drawText(safe(value), { x: M + 6, y: y - 15, size: 10, font });
    y -= h + 8;
  };

  // Header
  page.drawRectangle({ x: 0, y: A4[1] - 8, width: A4[0], height: 8, color: brand });
  const logo = org.brand?.logo_data_url?.match(/^data:image\/png;base64,(.+)$/)?.[1];
  if (logo) {
    const img = await doc.embedPng(Buffer.from(logo, "base64"));
    const s = 60 / img.height;
    page.drawImage(img, { x: A4[0] - M - img.width * s, y: A4[1] - M - 60, width: img.width * s, height: 60 });
  }
  text(org.name.toUpperCase(), { size: 12, f: bold, color: brand });
  text(`${org.contacts?.committee ? "Electoral Committee" : ""} ${org.contacts?.committee?.match(/\(.*\)/)?.[0] ?? ""}`.trim(), { size: 10, f: bold });
  text(e.title, { size: 14, f: bold });
  text(`Nomination form for the office of ${positionTitle}`, { size: 11, gap: 6 });
  text(`Serial number: ${form.serial_no}`, { size: 11, f: bold });
  text(`Issued to: ${prefillValue("member.full_name", m)} (${m.membership_no})`, { size: 10 });
  text(`Issued on: ${form.issued_at ? new Date(form.issued_at).toISOString().slice(0, 10) : "-"}`, { size: 10, gap: 8 });
  text(
    "This form is issued to the named member only and is not transferable. Complete every section, sign where indicated and " +
      "submit it through the election portal before the deadline shown in the timetable. Forms without a valid serial number will not be accepted.",
    { size: 9, color: rgb(0.3, 0.3, 0.3), gap: 10 },
  );

  for (const s of e.nomination_form.sections) {
    ensure(40);
    y -= 6;
    page.drawRectangle({ x: M, y: y - 18, width: W, height: 18, color: brand, opacity: 0.08 });
    page.drawText(safe(s.title), { x: M + 6, y: y - 13, size: 11, font: bold, color: brand });
    y -= 26;
    if (s.note) text(s.note, { size: 9, color: rgb(0.35, 0.35, 0.35), gap: 4 });
    for (const f of s.fields) fieldBox(f);
  }

  // Signature blocks
  for (const who of ["Candidate", "Sponsor", "Co-sponsor", "Agent"]) {
    ensure(50);
    y -= 10;
    page.drawLine({ start: { x: M, y: y - 25 }, end: { x: M + 220, y: y - 25 }, thickness: 0.75 });
    page.drawLine({ start: { x: M + 260, y: y - 25 }, end: { x: M + W, y: y - 25 }, thickness: 0.75 });
    page.drawText(safe(`${who}'s signature`), { x: M, y: y - 37, size: 9, font });
    page.drawText(safe("Date"), { x: M + 260, y: y - 37, size: 9, font });
    y -= 45;
  }

  // Part E: office use only
  ensure(200);
  y -= 16;
  page.drawRectangle({ x: M, y: y - 18, width: W, height: 18, color: brand, opacity: 0.08 });
  page.drawText(safe("Part E: For Electoral Committee use only"), { x: M + 6, y: y - 13, size: 11, font: bold, color: brand });
  y -= 30;
  for (const label of ["Comments", "Name of screening officer", "Signature and date", "Electoral Committee's recommendation", "Chairman's remarks", "Signature and date"]) {
    ensure(26);
    page.drawText(safe(label), { x: M, y: y - 10, size: 9, font });
    page.drawLine({ start: { x: M + 190, y: y - 12 }, end: { x: M + W, y: y - 12 }, thickness: 0.5, color: rgb(0.5, 0.5, 0.5) });
    y -= 24;
  }
  y -= 6;
  text("NB: Candidates are required to attach passport photographs of their sponsors, co-sponsors and election agents.", { size: 9, f: bold });

  pages.forEach((p, i) => {
    p.drawText(safe(`${org.short_name} | ${form.serial_no} | Page ${i + 1} of ${pages.length}`), {
      x: M, y: 25, size: 8, font, color: rgb(0.4, 0.4, 0.4),
    });
  });
  return Buffer.from(await doc.save());
}
