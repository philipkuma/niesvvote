// Usage: tsx scripts/import-members.ts <org-slug> <file.csv> [--dry-run] [--operator "Name"]
// CSV columns: membership_id, full_name, email, telephone, category, branch
import { readFileSync } from "node:fs";
import { sql } from "../src/lib/db";
import { importMembers } from "../src/lib/members-import";

async function main() {
  const [slug, file] = process.argv.slice(2);
  if (!slug || !file) throw new Error("Usage: tsx scripts/import-members.ts <org-slug> <file.csv> [--dry-run] [--operator Name]");
  const dryRun = process.argv.includes("--dry-run");
  const opIdx = process.argv.indexOf("--operator");
  const [org] = await sql<{ id: string }[]>`select id from organisations where slug = ${slug}`;
  if (!org) throw new Error(`No organisation ${slug}`);
  const r = await importMembers(org.id, readFileSync(file, "utf8"), { dryRun, actor: opIdx > -1 ? process.argv[opIdx + 1] : undefined });
  console.log(JSON.stringify({ ...r, errors: r.errors.slice(0, 50), warnings: r.warnings.slice(0, 50) }, null, 2));
  if (r.errors.length > 50 || r.warnings.length > 50) console.log(`(${r.errors.length} errors, ${r.warnings.length} warnings in total)`);
  console.log(dryRun ? "Dry run: nothing was written." : "Import complete.");
  await sql.end();
}
main().catch(async (e) => { console.error(e.message); await sql.end(); process.exit(1); });
