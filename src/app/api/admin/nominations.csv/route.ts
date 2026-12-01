import { NextResponse } from "next/server";
import { audit } from "@/lib/audit";
import { issuanceRows } from "@/lib/issuance";
import { clientIp, currentStaff, getOrg, hasRole } from "@/lib/request";

export const dynamic = "force-dynamic";

// Prefix cells that a spreadsheet would treat as formulas.
function cell(v: unknown): string {
  let s = v instanceof Date ? v.toISOString() : String(v ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export async function GET() {
  const org = await getOrg();
  const u = await currentStaff();
  if (!u || !hasRole(u, "election_admin", "reviewer", "auditor", "fee_verifier")) return new NextResponse("Forbidden", { status: 403 });
  const rows = await issuanceRows(org.id);
  const header = ["serial_no", "membership_no", "member_name", "grade", "branch", "position", "mode", "state", "issued_at", "requested_at", "pdf_downloads"];
  const lines = [header.join(",")].concat(rows.map((r) =>
    [r.serial_no, r.membership_no, r.member_name, r.grade, r.branch, r.position, r.mode, r.state, r.issued_at, r.created_at, r.downloaded_count].map(cell).join(",")));
  await audit({ organisationId: org.id, actorType: "staff", actorId: u.id, action: "export.issuance_register", detail: { rows: rows.length }, ip: await clientIp() });
  return new NextResponse(lines.join("\r\n"), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="nomination-issuance-register.csv"`, "Cache-Control": "no-store" },
  });
}
