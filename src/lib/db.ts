import postgres from "postgres";

declare global {
  // eslint-disable-next-line no-var
  var __sql: ReturnType<typeof postgres> | undefined;
}

function make() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  // Supabase's transaction pooler (port 6543) does not support prepared statements.
  const pooled = /:6543\//.test(url) || process.env.DATABASE_PREPARE === "false";
  return postgres(url, {
    max: Number(process.env.DATABASE_POOL_MAX ?? (process.env.VERCEL ? 3 : 10)),
    prepare: !pooled,
    idle_timeout: 20,
    onnotice: () => {},
    transform: { undefined: null },
  });
}

export const sql = globalThis.__sql ?? (globalThis.__sql = make());
export type Sql = typeof sql;
// Either the pool or a transaction handle.
export type Tx = Sql | postgres.TransactionSql;
