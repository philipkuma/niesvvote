// File storage for uploads (fee proofs, signed forms, documents).
// Drivers: "local" (disk; development or hosts with a persistent volume) and
// "supabase" (private Supabase Storage bucket; required on Vercel).
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, normalize } from "node:path";
import { randomUUID } from "node:crypto";
import { sha256Hex } from "./crypto";

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

const SIGNATURES: Array<{ mime: string; ext: string; magic: number[] }> = [
  { mime: "application/pdf", ext: "pdf", magic: [0x25, 0x50, 0x44, 0x46] },
  { mime: "image/jpeg", ext: "jpg", magic: [0xff, 0xd8, 0xff] },
  { mime: "image/png", ext: "png", magic: [0x89, 0x50, 0x4e, 0x47] },
];

/** Detects type from content, never from the file name or browser-supplied type. */
export function sniffType(buf: Buffer): { mime: string; ext: string } | null {
  for (const s of SIGNATURES) if (s.magic.every((b, i) => buf[i] === b)) return { mime: s.mime, ext: s.ext };
  return null;
}

function root() {
  return process.env.STORAGE_DIR ?? join(/* turbopackIgnore: true */ process.cwd(), ".storage");
}

export type Stored = { key: string; sha256: string; mime: string; size: number };

export async function putPrivate(orgId: string, folder: string, buf: Buffer): Promise<Stored> {
  if (buf.length === 0) throw new UploadError("upload_empty", "The file is empty.");
  if (buf.length > MAX_UPLOAD_BYTES) throw new UploadError("upload_size", "The file is larger than 5 MB.");
  const t = sniffType(buf);
  if (!t) throw new UploadError("upload_type", "Upload a PDF, JPG or PNG file.");
  const key = `${orgId}/${folder}/${randomUUID()}.${t.ext}`;
  if (driver() === "supabase") {
    await supabasePut(key, buf, t.mime);
    return { key, sha256: sha256Hex(buf), mime: t.mime, size: buf.length };
  }
  const path = join(/* turbopackIgnore: true */ root(), key);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, buf, { flag: "wx", mode: 0o600 });
  return { key, sha256: sha256Hex(buf), mime: t.mime, size: buf.length };
}

export async function getPrivate(key: string): Promise<Buffer> {
  if (driver() === "supabase") return supabaseGet(key);
  const path = normalize(join(/* turbopackIgnore: true */ root(), key));
  if (!path.startsWith(normalize(root()))) throw new Error("Invalid storage key");
  return readFile(path);
}

export class UploadError extends Error {
  constructor(public code: string, message: string) { super(message); }
}

function driver(): "local" | "supabase" {
  const d = process.env.STORAGE_DRIVER ?? "local";
  if (d !== "local" && d !== "supabase") throw new Error(`Unknown STORAGE_DRIVER ${d}`);
  return d;
}

// Supabase Storage over its REST API with the server-only secret key.
// The bucket must be private; the key bypasses storage RLS and never reaches browsers.
function supabaseConfig() {
  const url = process.env.SUPABASE_URL?.replace(/\/$/, "");
  const key = process.env.SUPABASE_SECRET_KEY;
  const bucket = process.env.STORAGE_BUCKET ?? "private-uploads";
  if (!url || !key) throw new Error("SUPABASE_URL and SUPABASE_SECRET_KEY must be set for STORAGE_DRIVER=supabase");
  return { url, key, bucket };
}

function objectPath(key: string) {
  if (!/^[0-9a-f-]+\/[a-z-]+\/[0-9a-f-]+\.(pdf|jpg|png)$/i.test(key)) throw new Error("Invalid storage key");
  return key.split("/").map(encodeURIComponent).join("/");
}

async function supabasePut(key: string, buf: Buffer, mime: string) {
  const c = supabaseConfig();
  const r = await fetch(`${c.url}/storage/v1/object/${c.bucket}/${objectPath(key)}`, {
    method: "POST",
    headers: { apikey: c.key, Authorization: `Bearer ${c.key}`, "Content-Type": mime, "x-upsert": "false", "cache-control": "no-store" },
    body: new Uint8Array(buf),
  });
  if (!r.ok) throw new Error(`Storage upload failed: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
}

async function supabaseGet(key: string): Promise<Buffer> {
  const c = supabaseConfig();
  const r = await fetch(`${c.url}/storage/v1/object/authenticated/${c.bucket}/${objectPath(key)}`, {
    headers: { apikey: c.key, Authorization: `Bearer ${c.key}` },
  });
  if (!r.ok) throw new Error(`Storage download failed: HTTP ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}
