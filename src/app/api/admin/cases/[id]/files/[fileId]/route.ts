import { NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { audit } from "@/lib/audit";
import { clientIp, currentStaff, getOrg, hasRole } from "@/lib/request";
import { getPrivate } from "@/lib/storage";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string; fileId: string }> }) {
  const { id, fileId } = await params;
  const uuid = /^[0-9a-f-]{36}$/i;
  if (!uuid.test(id) || !uuid.test(fileId)) return new NextResponse("Not found", { status: 404 });
  const org = await getOrg();
  const u = await currentStaff();
  if (!u) return NextResponse.redirect(new URL("/admin/login", req.url));
  if (!hasRole(u, "election_admin", "reviewer", "returning_officer", "auditor")) return new NextResponse("Not found", { status: 404 });
  const [f] = await sql<{ id: string; storage_key: string; mime: string; case_no: string; election_id: string }[]>`
    select x.id, x.storage_key, x.mime, c.case_no, c.election_id from case_files x join cases c on c.id = x.case_id
    where x.id = ${fileId} and x.case_id = ${id} and x.organisation_id = ${org.id}`;
  if (!f) return new NextResponse("Not found", { status: 404 });
  await audit({ organisationId: org.id, electionId: f.election_id, actorType: "staff", actorId: u.id, action: "case.file_viewed", targetType: "case", targetId: id,
    detail: { file_id: f.id }, ip: await clientIp() });
  const buf = await getPrivate(f.storage_key);
  const ext = f.mime === "application/pdf" ? "pdf" : f.mime === "image/png" ? "png" : "jpg";
  return new NextResponse(new Uint8Array(buf), { headers: {
    "Content-Type": f.mime, "Content-Disposition": `${f.mime === "application/pdf" ? "attachment" : "inline"}; filename="${f.case_no}-${f.id.slice(0, 8)}.${ext}"`,
    "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; img-src 'self'; sandbox",
  } });
}
