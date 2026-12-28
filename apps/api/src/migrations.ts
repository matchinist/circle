import { readdir, readFile } from "node:fs/promises";
import type { Sql } from "./db.ts";

const dir = new URL("../migrations/", import.meta.url);

/** Applies pending *.sql files in name order, all in one transaction. */
export async function migrate(sql: Sql) {
  const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
  await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(727001)`;
    await tx`CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY)`;
    for (const name of files) {
      const done = await tx`SELECT 1 FROM schema_migrations WHERE name = ${name}`;
      if (done.length) continue;
      await tx.unsafe(await readFile(new URL(name, dir), "utf8"));
      await tx`INSERT INTO schema_migrations (name) VALUES (${name})`;
    }
  });
}
