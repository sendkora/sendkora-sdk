import { PGlite } from "@electric-sql/pglite";
import { generateDrizzleJson, generateMigration } from "drizzle-kit/api";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "../src/pg.ts";
import { runDrizzleChecks } from "./shared.ts";

// The tables come from drizzle-kit, so the test runs on the schema apps get.
const ddl = await generateMigration(generateDrizzleJson({}), generateDrizzleJson(schema));

// One PGlite (it takes seconds to start), emptied before each test: they run one after the other.
const pg = new PGlite();

runDrizzleChecks("PostgreSQL (PGlite)", async () => {
  await pg.exec("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  for (const statement of ddl) await pg.exec(statement);
  return schema.drizzleStore(drizzle(pg, { schema }));
});
