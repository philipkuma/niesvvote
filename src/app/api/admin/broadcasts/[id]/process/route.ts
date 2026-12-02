import { NextResponse } from "next/server";
import { clientIp, currentStaff, getOrg, isOwner } from "@/lib/request";
import { BroadcastError, processBroadcast } from "@/lib/broadcasts";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Sends the next batches of an announcement for up to ~40 seconds. The page calls this until it reports done. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (!origin || !host || new URL(origin).host !== host) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const { id } = await params;
  const org = await getOrg();
  const u = await currentStaff();
  if (!u) return NextResponse.json({ error: "signed_out" }, { status: 401 });
  if (!isOwner(u)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  try {
    return NextResponse.json(await processBroadcast(org, u.id, id, 40_000, await clientIp()));
  } catch (err) {
    if (err instanceof BroadcastError) return NextResponse.json({ error: err.message }, { status: 409 });
    throw err;
  }
}
