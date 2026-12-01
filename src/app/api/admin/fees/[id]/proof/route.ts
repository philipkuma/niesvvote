import { NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { audit } from "@/lib/audit";
import { getPrivate } from "@/lib/storage";
import { clientIp, currentStaff, getOrg, hasRole } from "@/lib/request";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const org = await getOrg();
  const u = await currentStaff();
  if (!u || !hasRole(u, "fee_verifier", "election_admin", "auditor")) return new NextResponse("Forbidden", { status: 403 });
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new NextResponse("Not found", { status: 404 });
  const [p] = await sql<{ proof_storage_key: string | null; proof_mime: string | null; election_id: string }[]>`
    select proof_storage_key, proof_mime, election_id from fee_payments where id = ${id} and organisation_id = ${org.id}`;
  if (!p?.proof_storage_key) return new NextResponse("Not found", { status: 404 });
  const buf = await getPrivate(p.proof_storage_key);
  await audit({ organisationId: org.id, electionId: p.election_id, actorType: "staff", actorId: u.id, action: "fee.proof_viewed",
    targetType: "fee_payment", targetId: id, ip: await clientIp() });
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      "Content-Type": p.proof_mime ?? "application/octet-stream",
      "Content-Disposition": "inline",
      "Cache-Control": "private, no-store",
      "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
    },
  });
}
