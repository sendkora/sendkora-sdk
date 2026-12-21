import { Database } from "bun:sqlite";
import { generateSQLiteDrizzleJson, generateSQLiteMigration } from "drizzle-kit/api";
import { drizzle } from "drizzle-orm/bun-sqlite";
import * as schema from "../src/sqlite.ts";
import { runDrizzleChecks } from "./shared.ts";

// The tables come from drizzle-kit, so the test runs on the schema apps get.
const ddl = await generateSQLiteMigration(
  await generateSQLiteDrizzleJson({}),
  await generateSQLiteDrizzleJson(schema),
);

runDrizzleChecks("SQLite", async () => {
  const sqlite = new Database(":memory:");
  for (const statement of ddl) sqlite.run(statement);
  return schema.drizzleStore(drizzle(sqlite, { schema }));
});
