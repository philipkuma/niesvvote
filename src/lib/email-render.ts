// Renders announcement bodies (light markdown) into a branded HTML email and a plain-text twin.
// Supported: "## " headings, "- " bullets, "1. " steps, "| a | b |" tables, **bold**,
// [text](https://…) links and bare https:// URLs, www. addresses and email addresses.
// All input is escaped first; only the tags produced here reach the HTML.

export const BODY_HINT = `Blank line between paragraphs. "## " starts a heading, "- " a bullet, "1. " a numbered step, **bold** for emphasis. Tables: | Stage | Dates | rows.`;

export type EmailBrand = { orgName: string; committee: string; logoUrl: string | null; primary: string; accent: string; footer: string };

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export type Block =
  | { t: "h"; text: string }
  | { t: "ul"; items: string[] }
  | { t: "ol"; items: string[] }
  | { t: "table"; rows: string[][]; header: boolean }
  | { t: "p"; lines: string[] };

export function parseBlocks(body: string): Block[] {
  const out: Block[] = [];
  for (const raw of body.replace(/\r\n/g, "\n").split(/\n{2,}/)) {
    const b = raw.trim();
    if (!b) continue;
    if (b.startsWith("## ")) { out.push({ t: "h", text: b.slice(3).trim() }); continue; }
    const lines = b.split("\n").map((l) => l.trim());
    if (lines.every((l) => /^- /.test(l))) { out.push({ t: "ul", items: lines.map((l) => l.slice(2)) }); continue; }
    if (lines.every((l) => /^\d+\. /.test(l))) { out.push({ t: "ol", items: lines.map((l) => l.replace(/^\d+\. /, "")) }); continue; }
    if (lines.every((l) => /^\|.*\|$/.test(l))) {
      const isRule = (l: string) => /^\|[\s:|-]+\|$/.test(l);
      const header = lines.length > 1 && isRule(lines[1]);
      const rows = lines.filter((l) => !isRule(l)).map((l) => l.slice(1, -1).split("|").map((c) => c.trim()));
      out.push({ t: "table", rows, header });
      continue;
    }
    out.push({ t: "p", lines });
  }
  return out;
}

/** Inline formatting on already-escaped text. */
function inlineHtml(text: string, linkColour: string): string {
  let s = esc(text);
  const a = (href: string, label: string) => `<a href="${href}" style="color:${linkColour};text-decoration:underline">${label}</a>`;
  const links: string[] = [];
  const keep = (html: string) => { links.push(html); return `\u0000${links.length - 1}\u0000`; };
  s = s.replace(/\[([^\]]+)\]\(((?:https:\/\/|mailto:)[^)\s]+)\)/g, (_, label, href) => keep(a(href, label)));
  s = s.replace(/\bhttps:\/\/[^\s<)]+[^\s<).,;:]/g, (u) => keep(a(u, u)));
  s = s.replace(/\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/g, (m) => keep(a(`mailto:${m}`, m)));
  s = s.replace(/\bwww\.[\w-]+(?:\.[\w-]+)+\b/g, (w) => keep(a(`https://${w}`, w)));
  s = s.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => links[Number(i)]);
}

function inlineText(text: string): string {
  return text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, href) => {
    const target = href.replace(/^mailto:/, "");
    return label === target || `https://${label}` === target ? label : `${label} (${target})`;
  }).replace(/\*\*(.+?)\*\*/g, "$1");
}

export function renderText(subject: string, body: string, brand: EmailBrand): string {
  const parts: string[] = [];
  for (const b of parseBlocks(body)) {
    if (b.t === "h") parts.push(inlineText(b.text).toUpperCase());
    else if (b.t === "ul") parts.push(b.items.map((i) => `- ${inlineText(i)}`).join("\n"));
    else if (b.t === "ol") parts.push(b.items.map((i, n) => `${n + 1}. ${inlineText(i)}`).join("\n"));
    else if (b.t === "table") parts.push((b.header ? b.rows.slice(1) : b.rows).map((r) => r.map(inlineText).join(": ")).join("\n"));
    else parts.push(b.lines.map(inlineText).join("\n"));
  }
  return `${subject}\n\n${parts.join("\n\n")}\n\n--\n${brand.footer}\n`;
}

export function renderHtml(subject: string, body: string, brand: EmailBrand): string {
  const ink = "#141C45", muted = "#4A5280", rule = "#DCE0EA";
  const font = "font-family:'Segoe UI',Helvetica,Arial,sans-serif";
  const p = `margin:0 0 16px;font-size:16px;line-height:1.6;color:${ink};${font}`;
  const html: string[] = [];
  for (const b of parseBlocks(body)) {
    if (b.t === "h") {
      html.push(`<h2 style="margin:28px 0 12px;font-family:Georgia,'Times New Roman',serif;font-size:21px;line-height:1.3;font-weight:bold;color:${brand.primary}">${inlineHtml(b.text, brand.primary)}</h2>`);
    } else if (b.t === "ul" || b.t === "ol") {
      const tag: string = b.t;
      html.push(`<${tag} style="margin:0 0 16px;padding-left:22px;color:${ink};${font}">${b.items.map((i) => `<li style="margin:0 0 10px;font-size:16px;line-height:1.55">${inlineHtml(i, brand.primary)}</li>`).join("")}</${tag}>`);
    } else if (b.t === "table") {
      const rows = b.rows.map((r, ri) => {
        const head = b.header && ri === 0;
        return `<tr>${r.map((c, ci) => head
          ? `<th align="left" style="padding:8px 12px;border-bottom:2px solid ${brand.primary};font-size:13px;color:${muted};${font};font-weight:600">${inlineHtml(c, brand.primary)}</th>`
          : `<td style="padding:10px 12px;border-bottom:1px solid ${rule};font-size:15px;line-height:1.45;color:${ink};${font};${ci === r.length - 1 ? "font-weight:600" : ""}">${inlineHtml(c, brand.primary)}</td>`).join("")}</tr>`;
      }).join("");
      html.push(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:0 0 16px">${rows}</table>`);
    } else {
      html.push(`<p style="${p}">${b.lines.map((l) => inlineHtml(l, brand.primary)).join("<br>")}</p>`);
    }
  }
  const logo = brand.logoUrl
    ? `<td width="76" valign="middle"><div style="background:#ffffff;border-radius:8px;padding:6px;width:64px"><img src="${esc(brand.logoUrl)}" width="64" alt="${esc(brand.orgName)}" style="display:block;width:64px;height:auto;border:0"></div></td>`
    : "";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#F5F6F9">
<div style="display:none;max-height:0;overflow:hidden">${esc(subject)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F5F6F9"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:620px;background:#ffffff;border:1px solid ${rule};border-radius:12px;overflow:hidden">
<tr><td style="background:${brand.primary};padding:24px 28px">
<table role="presentation" cellpadding="0" cellspacing="0"><tr>${logo}
<td valign="middle" style="padding-left:${brand.logoUrl ? 14 : 0}px;${font};color:#ffffff"><div style="font-size:15px;font-weight:600;line-height:1.35">${esc(brand.orgName)}</div><div style="font-size:14px;color:#C9CEE3;line-height:1.35">${esc(brand.committee)}</div></td>
</tr></table>
<h1 style="margin:22px 0 0;font-family:Georgia,'Times New Roman',serif;font-size:28px;line-height:1.2;font-weight:bold;color:#ffffff">${esc(subject)}</h1>
<div style="height:3px;width:56px;background:${brand.accent};margin-top:16px"></div>
</td></tr>
<tr><td style="padding:28px 28px 12px">${html.join("\n")}</td></tr>
<tr><td style="padding:18px 28px 24px;border-top:1px solid ${rule};${font};font-size:13px;line-height:1.5;color:${muted}">${inlineHtml(brand.footer, brand.primary)}</td></tr>
</table>
</td></tr></table>
</body></html>`;
}
