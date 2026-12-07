import { NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { audit } from "@/lib/audit";
import { clientIp, currentMember, currentStaff, getOrg, hasRole } from "@/lib/request";
import { getPrivate } from "@/lib/storage";

export const dynamic = "force-dynamic";

/** A nomination document, for the candidate who uploaded it or Committee staff who review nominations. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string; fileId: string }> }) {
  const { id, fileId } = await params;
  const uuid = /^[0-9a-f-]{36}$/i;
  if (!uuid.test(id) || !uuid.test(fileId)) return new NextResponse("Not found", { status: 404 });
  const org = await getOrg();
  const [f] = await sql<{ id: string; kind: string; storage_key: string; mime: string; member_id: string; serial_no: string; election_id: string }[]>`
    select x.id, x.kind, x.storage_key, x.mime, f.member_id, f.serial_no, f.election_id from nomination_files x
    join nomination_forms f on f.id = x.nomination_form_id
    where x.id = ${fileId} and x.nomination_form_id = ${id} and x.organisation_id = ${org.id}`;
  if (!f) return new NextResponse("Not found", { status: 404 });

  const staff = await currentStaff();
  const member = staff ? null : await currentMember();
  if (staff) {
    if (!hasRole(staff, "election_admin", "reviewer", "auditor", "returning_officer")) return new NextResponse("Not found", { status: 404 });
    await audit({ organisationId: org.id, electionId: f.election_id, actorType: "staff", actorId: staff.id, action: "nomination.file_viewed",
      targetType: "nomination_form", targetId: id, detail: { file_id: f.id, kind: f.kind }, ip: await clientIp() });
  } else if (!member) {
    return NextResponse.redirect(new URL("/login", req.url));
  } else if (member.id !== f.member_id) {
    return new NextResponse("Not found", { status: 404 });
  }
  const buf = await getPrivate(f.storage_key);
  const ext = f.mime === "application/pdf" ? "pdf" : f.mime === "image/png" ? "png" : "jpg";
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      "Content-Type": f.mime,
      "Content-Disposition": `${f.mime === "application/pdf" ? "attachment" : "inline"}; filename="${f.serial_no}-${f.kind}.${ext}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; img-src 'self'; sandbox",
    },
  });
}
