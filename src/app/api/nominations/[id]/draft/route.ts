import { NextResponse } from "next/server";
import { clientIp, currentMember, getOrg } from "@/lib/request";
import { currentElection } from "@/lib/elections";
import { formForMember, NominationError, saveDraft } from "@/lib/nominations";

export const dynamic = "force-dynamic";

/** Autosave endpoint for the online nomination form. Same-origin JSON only. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (!origin || !host || new URL(origin).host !== host) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  if (!(req.headers.get("content-type") ?? "").startsWith("application/json")) return NextResponse.json({ error: "bad_request" }, { status: 400 });

  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const org = await getOrg();
  const m = await currentMember();
  if (!m) return NextResponse.json({ error: "signed_out" }, { status: 401 });
  const e = await currentElection(org.id);
  const form = await formForMember(org.id, m.id, id);
  if (!e || !form) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ error: "bad_request" }, { status: 400 });
  const input: Record<string, string> = {};
  for (const [k, v] of Object.entries(body)) if (typeof v === "string" && k.length < 80) input[k] = v.slice(0, 4000);

  try {
    await saveDraft(org.id, e, m, form, input, await clientIp());
  } catch (err) {
    if (err instanceof NominationError) return NextResponse.json({ error: err.code }, { status: 409 });
    throw err;
  }
  return NextResponse.json({ ok: true, savedAt: new Date().toISOString() });
}
