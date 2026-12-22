import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { email } from "@sendkora/core/testing";
import { generateSQLiteDrizzleJson, generateSQLiteMigration } from "drizzle-kit/api";
import { drizzle } from "drizzle-orm/bun-sqlite";
import * as schema from "../src/sqlite.ts";
import { isConflict } from "../src/store.ts";

describe("isConflict", () => {
  test("knows each driver's unique-key error, wrapped or not", () => {
    const wrapped = (cause: object) => Object.assign(new Error("Failed query"), { cause });
    expect(isConflict(wrapped({ code: "23505" }))).toBe(true);
    expect(isConflict(wrapped({ code: "ER_DUP_ENTRY" }))).toBe(true);
    expect(
      isConflict(wrapped({ code: "SQLITE_CONSTRAINT", extendedCode: "SQLITE_CONSTRAINT_UNIQUE" })),
    ).toBe(true);
    expect(
      isConflict(new Error("D1_ERROR: UNIQUE constraint failed: sendkora_events.dedupe_key")),
    ).toBe(true);
  });

  test("leaves other constraint errors alone", () => {
    expect(
      isConflict({ code: "SQLITE_CONSTRAINT", extendedCode: "SQLITE_CONSTRAINT_NOTNULL" }),
    ).toBe(false);
    expect(isConflict(new Error("NOT NULL constraint failed: sendkora_emails.subject"))).toBe(
      false,
    );
    expect(isConflict(null)).toBe(false);
  });
});

describe("D1's limit of 100 bound parameters per query", () => {
  test("no query passes it, even with 50 recipients or 200 emails", async () => {
    const ddl = await generateSQLiteMigration(
      await generateSQLiteDrizzleJson({}),
      await generateSQLiteDrizzleJson(schema),
    );
    const sqlite = new Database(":memory:");
    for (const statement of ddl) sqlite.run(statement);
    let most = 0;
    const db = drizzle(sqlite, {
      logger: {
        logQuery: (_q, params) => {
          most = Math.max(most, params.length);
        },
      },
    });
    const store = schema.drizzleStore(db);

    const many = email({
      recipients: Array.from(
        { length: 50 },
        (_, i) => ({ address: `r${i}@y.io`, type: "to", status: "sent" }) as const,
      ),
    });
    await store.saveEmail(many);
    for (let i = 0; i < 200; i++)
      await store.saveEmail(
        email({ id: `e${i}`, recipients: [{ address: "same@y.io", type: "to", status: "sent" }] }),
      );
    expect((await store.emails.get(many.id))?.recipients).toHaveLength(50);
    expect((await store.recipient("same@y.io")).emails).toHaveLength(200);
    expect(await store.suppressed(Array.from({ length: 150 }, (_, i) => `s${i}@y.io`))).toEqual([]);
    expect(most).toBeLessThanOrEqual(100);
  });
});

describe("app-wide preferences written twice at once", () => {
  test("a later choice replaces every duplicate row", async () => {
    const ddl = await generateSQLiteMigration(
      await generateSQLiteDrizzleJson({}),
      await generateSQLiteDrizzleJson(schema),
    );
    const sqlite = new Database(":memory:");
    for (const statement of ddl) sqlite.run(statement);
    const db = drizzle(sqlite, { schema });
    // What two concurrent first writes leave: NULL tenants pass the unique index.
    const row = { address: "b@y.io", category: "news", subscribed: false, updatedAt: new Date() };
    await db.insert(schema.sendkoraPreferences).values([row, row]);
    const store = schema.drizzleStore(db);
    await store.setPreference({ address: "b@y.io", category: "news", subscribed: true });
    const rows = await store.preferences({ addresses: ["b@y.io"], category: "news" });
    expect(rows.map((each) => each.subscribed)).toEqual([true, true]);
  });
});

describe("updateQueued cut in the middle", () => {
  for (const cut of [1, 2])
    test(`made again after its write ${cut} failed, it leaves nothing queued`, async () => {
      const ddl = await generateSQLiteMigration(
        await generateSQLiteDrizzleJson({}),
        await generateSQLiteDrizzleJson(schema),
      );
      const sqlite = new Database(":memory:");
      for (const statement of ddl) sqlite.run(statement);
      const db = drizzle(sqlite, { schema });
      const store = schema.drizzleStore(db);
      const saved = email({
        status: "queued",
        recipients: [{ address: "b@y.io", type: "to", status: "queued" }],
      });
      await store.saveEmail(saved);
      const { update } = db;
      let writes = 0;
      db.update = ((table: never) => {
        if (++writes === cut) throw new Error("connection lost");
        return update.call(db, table);
      }) as typeof update;
      const result = { status: "failed", attempts: 3, error: "down" } as const;
      await expect(store.updateQueued(saved.id, result)).rejects.toThrow("connection lost");
      await store.updateQueued(saved.id, result);
      const read = await store.emails.get(saved.id);
      expect([read?.status, read?.recipients[0]?.status]).toEqual(["failed", "failed"]);
    });
});
