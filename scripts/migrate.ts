// Applies db/migrations/*.sql in order, then optional seed files.
// Usage: tsx scripts/migrate.ts [--seed niesv]
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import postgres from "postgres";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");
const sql = postgres(url, { max: 1, onnotice: () => {} });

async function main() {
  await sql`create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())`;
  const dir = join(process.cwd(), "db/migrations");
  const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  for (const f of files) {
    const [done] = await sql`select 1 from schema_migrations where name = ${f}`;
    if (done) continue;
    await sql.begin(async (tx) => {
      await tx.unsafe(readFileSync(join(dir, f), "utf8"));
      await tx`insert into schema_migrations (name) values (${f})`;
    });
    console.log("applied", f);
  }
  const seedIdx = process.argv.indexOf("--seed");
  if (seedIdx > -1) {
    const name = process.argv[seedIdx + 1];
    const seedDir = join(process.cwd(), "db/seed");
    for (const f of readdirSync(seedDir).filter((x) => x.startsWith(name) && x.endsWith(".sql")).sort()) {
      await sql.unsafe(readFileSync(join(seedDir, f), "utf8"));
      console.log("seeded", f);
    }
  }
  await sql.end();
}

main().catch(async (e) => {
  console.error(e);
  await sql.end();
  process.exit(1);
});
