import { NextResponse } from "next/server";
import { audit } from "@/lib/audit";
import { clientIp, currentStaff, getOrg, hasRole } from "@/lib/request";
import { currentElection } from "@/lib/elections";
import { frozenRegister, registerCsv } from "@/lib/register";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const org = await getOrg();
  const u = await currentStaff();
  if (!u) return NextResponse.redirect(new URL("/admin/login", req.url));
  if (!hasRole(u, "election_admin", "register_officer", "returning_officer", "auditor")) return new NextResponse("Not found", { status: 404 });
  const e = await currentElection(org.id);
  const f = e ? await frozenRegister(e.id) : null;
  if (!e || !f) return new NextResponse("The register is not frozen yet.", { status: 404 });
  await audit({ organisationId: org.id, electionId: e.id, actorType: "staff", actorId: u.id, action: "register.exported", targetType: "voter_register", targetId: f.id, ip: await clientIp() });
  return new NextResponse(await registerCsv(f.id), { headers: {
    "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="voter-register-${f.entries_sha256.slice(0, 8)}.csv"`, "Cache-Control": "private, no-store",
  } });
}
