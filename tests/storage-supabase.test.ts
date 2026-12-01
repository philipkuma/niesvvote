import { afterEach, describe, expect, it, vi } from "vitest";
import { getPrivate, putPrivate } from "@/lib/storage";

describe("supabase storage driver", () => {
  afterEach(() => { vi.unstubAllGlobals(); delete process.env.STORAGE_DRIVER; });

  it("uploads to the private bucket with the secret key and reads it back", async () => {
    process.env.STORAGE_DRIVER = "supabase";
    process.env.SUPABASE_URL = "https://abc.supabase.co/";
    process.env.SUPABASE_SECRET_KEY = "sb_secret_test";
    const calls: Array<{ url: string; init: RequestInit }> = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
      calls.push({ url, init });
      return init.method === "POST" ? new Response("{}", { status: 200 }) : new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46]), { status: 200 });
    });
    const orgId = "11111111-2222-3333-4444-555555555555";
    const s = await putPrivate(orgId, "fee-proofs", Buffer.from("%PDF-1.4 x"));
    expect(calls[0].url).toMatch(new RegExp(`^https://abc\\.supabase\\.co/storage/v1/object/private-uploads/${orgId}/fee-proofs/[0-9a-f-]+\\.pdf$`));
    expect((calls[0].init.headers as Record<string, string>).apikey).toBe("sb_secret_test");
    const back = await getPrivate(s.key);
    expect(calls[1].url).toContain("/storage/v1/object/authenticated/private-uploads/");
    expect(back.subarray(0, 4).toString()).toBe("%PDF");
    await expect(getPrivate("../../etc/passwd")).rejects.toThrow(/Invalid storage key/);
  });

  it("reports upload failures instead of pretending to succeed", async () => {
    process.env.STORAGE_DRIVER = "supabase";
    process.env.SUPABASE_URL = "https://abc.supabase.co";
    process.env.SUPABASE_SECRET_KEY = "k";
    vi.stubGlobal("fetch", async () => new Response("bucket not found", { status: 404 }));
    await expect(putPrivate("11111111-2222-3333-4444-555555555555", "fee-proofs", Buffer.from("%PDF-1.4"))).rejects.toThrow(/HTTP 404/);
  });
});
