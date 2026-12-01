import { execSync } from "node:child_process";
import postgres from "postgres";

export default async function setup() {
  const url = process.env.TEST_DATABASE_URL ?? "postgres://postgres@localhost/election_test?host=/tmp";
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  await sql.unsafe("drop schema public cascade; create schema public;");
  await sql.end();
  execSync("npx tsx scripts/migrate.ts --seed niesv", { env: { ...process.env, DATABASE_URL: url }, stdio: "inherit" });
}
