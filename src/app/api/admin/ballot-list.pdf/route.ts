import { NextResponse } from "next/server";
import { audit } from "@/lib/audit";
import { clientIp, currentStaff, getOrg, hasRole } from "@/lib/request";
import { currentElection } from "@/lib/elections";
import { ballotListPdf } from "@/lib/ballot-pdf";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const org = await getOrg();
  const u = await currentStaff();
  if (!u) return NextResponse.redirect(new URL("/admin/login", req.url));
  if (!hasRole(u, "election_admin", "returning_officer", "auditor")) return new NextResponse("Not found", { status: 404 });
  const e = await currentElection(org.id);
  if (!e) return new NextResponse("Not found", { status: 404 });
  const { pdf, fingerprint, count } = await ballotListPdf(org, e);
  await audit({ organisationId: org.id, electionId: e.id, actorType: "staff", actorId: u.id, action: "list.ballot_list_generated",
    detail: { candidates: count, fingerprint }, ip: await clientIp() });
  return new NextResponse(new Uint8Array(pdf), { headers: {
    "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="ballot-list-${fingerprint.slice(0, 8)}.pdf"`, "Cache-Control": "private, no-store",
  } });
}
