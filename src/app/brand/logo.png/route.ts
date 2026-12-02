import { getOrg } from "@/lib/request";

export const dynamic = "force-dynamic";

/** The organisation's logo as a real image URL, for emails (most mail clients block data: URIs). */
export async function GET() {
  const org = await getOrg();
  const m = /^data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/=]+)$/.exec(org.brand.logo_data_url ?? "");
  if (!m) return new Response("Not found", { status: 404 });
  return new Response(Buffer.from(m[2], "base64"), {
    headers: { "Content-Type": m[1], "Cache-Control": "public, max-age=86400", "X-Content-Type-Options": "nosniff" },
  });
}
