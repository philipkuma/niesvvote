import { NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { audit } from "@/lib/audit";
import { currentElection, positions } from "@/lib/elections";
import { formForMember } from "@/lib/nominations";
import { nominationPdf } from "@/lib/pdf";
import { clientIp, currentMember, getOrg } from "@/lib/request";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const org = await getOrg();
  const m = await currentMember();
  if (!m) return NextResponse.redirect(new URL("/login", _req.url));
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new NextResponse("Not found", { status: 404 });
  const form = await formForMember(org.id, m.id, id);
  const e = await currentElection(org.id);
  if (!form || !e || !["issued", "draft", "awaiting_sponsors", "submitted"].includes(form.state)) return new NextResponse("Not found", { status: 404 });
  const pos = (await positions(org.id, e.id)).find((p) => p.id === form.position_id)!;
  const pdf = await nominationPdf(org, e, pos.title, form, m);
  await sql`update nomination_forms set downloaded_count = downloaded_count + 1, last_downloaded_at = now() where id = ${form.id}`;
  await audit({ organisationId: org.id, electionId: e.id, actorType: "member", actorId: m.id, action: "nomination.pdf_downloaded",
    targetType: "nomination_form", targetId: form.id, ip: await clientIp() });
  return new NextResponse(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${form.serial_no}.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
}
