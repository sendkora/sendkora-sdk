import { afterAll, describe, test } from "bun:test";
import { generateMySQLDrizzleJson, generateMySQLMigration } from "drizzle-kit/api";
import { drizzle } from "drizzle-orm/mysql2";
import { createPool } from "mysql2/promise";
import * as schema from "../src/mysql.ts";
import { runDrizzleChecks } from "./shared.ts";

// Runs against a real server only: SENDKORA_TEST_MYSQL=mysql://root:test@localhost:3306/sendkora
const url = process.env.SENDKORA_TEST_MYSQL;

if (!url) describe.skip("MySQL (set SENDKORA_TEST_MYSQL)", () => test("skipped", () => {}));
else {
  // A throwaway local or CI server without TLS: fetching its RSA key is safe there, never in an app.
  const pool = createPool({ uri: url, allowPublicKeyRetrieval: true });
  const ddl = await generateMySQLMigration(
    await generateMySQLDrizzleJson({}),
    await generateMySQLDrizzleJson(schema),
  );
  const tables = [
    "sendkora_events",
    "sendkora_recipients",
    "sendkora_suppressions",
    "sendkora_preferences",
    "sendkora_emails",
  ];

  afterAll(() => pool.end());

  runDrizzleChecks("MySQL", async () => {
    // One database, emptied before each test: the tests run one after the other.
    for (const table of tables) await pool.query(`DROP TABLE IF EXISTS \`${table}\``);
    for (const statement of ddl) await pool.query(statement);
    return schema.drizzleStore(drizzle(pool, { schema, mode: "default" }));
  });
}
