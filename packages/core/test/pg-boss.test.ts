import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { PGlite } from "@electric-sql/pglite";
import { fromPglite, PgBoss } from "pg-boss";
import { createSendkora } from "../src/client.ts";
import { memoryStore } from "../src/memory.ts";
import { pgBossQueue } from "../src/pg-boss.ts";
import { testProvider } from "../src/providers/test.ts";
import type { SendJob } from "../src/queue.ts";
import { ProviderError } from "../src/types.ts";

// The real pg-boss on a real PostgreSQL (PGlite): only the providers are fake.
const pg = new PGlite();
const boss = new PgBoss({ db: fromPglite(pg), backend: "pglite" });
boss.on("error", (error) => console.error(error));

beforeAll(async () => {
  await boss.start();
}, 60_000);
afterAll(async () => {
  await boss.stop({ graceful: false });
  await pg.close();
}, 60_000);

const rows = async (name: string) =>
  (
    await pg.query<{ id: string; state: string; wait: number; kept: number }>(
      `SELECT id, state, extract(epoch FROM start_after - created_on)::float AS wait,
         extract(epoch FROM keep_until - start_after)::float AS kept
       FROM pgboss.job WHERE name = $1 ORDER BY start_after`,
      [name],
    )
  ).rows;

async function until(check: () => boolean | Promise<boolean>) {
  for (let tries = 0; tries < 200; tries++) {
    if (await check()) return;
    await Bun.sleep(50);
  }
  throw new Error("nothing happened in 10 seconds");
}

const valid = { from: "a@x.io", to: "b@y.io", subject: "S", text: "T" };

function setup(name: string, provider = testProvider(), concurrency?: number) {
  const queue = pgBossQueue(boss, { name, concurrency });
  const store = memoryStore();
  const mail = createSendkora({
    mode: "production",
    providers: [provider],
    routes: { transactional: { providers: ["test"] } },
    retryDelays: [],
    store,
    queue,
    logger: { warn() {} },
  });
  return { queue, store, mail, provider };
}

describe("pgBossQueue", () => {
  test("queues in PostgreSQL and sends from the worker", async () => {
    const { queue, store, mail, provider } = setup("happy");
    const content = new Uint8Array([0, 200, 255]);
    const { data } = await mail.send({
      ...valid,
      subject: "Code « 482 913 »",
      attachments: [{ filename: "a.bin", content }],
    });
    expect(data?.status).toBe("queued");
    expect((await rows("happy")).map((row) => row.id)).toEqual([data?.id as string]);

    await queue.work(mail.processJob);
    await until(async () => (await store.emails.get(data?.id as string))?.status === "sent");
    expect(provider.sent[0]?.subject).toBe("Code « 482 913 »");
    expect(provider.sent[0]?.attachments[0]?.content).toEqual(content);
    await until(async () => (await rows("happy"))[0]?.state === "completed");
  }, 30_000);

  test("takes text PostgreSQL refuses in JSON: half an emoji, a null character", async () => {
    const { queue, mail, provider } = setup("text");
    const { data } = await mail.send({ ...valid, subject: "Hi 👋".slice(0, 4), text: "a\0b 👋" });
    expect(data?.status).toBe("queued");
    await queue.work(mail.processJob);
    await until(() => provider.sent.length === 1);
    expect(provider.sent[0]).toMatchObject({ subject: "Hi ", text: "ab 👋" });
  }, 30_000);

  test("empties the queue without a pause between two emails", async () => {
    const { queue, mail, provider } = setup("fast", testProvider(), 1);
    for (let i = 0; i < 20; i++) await mail.send(valid);
    await queue.work(mail.processJob);
    // pg-boss looks for jobs every 2 seconds: one email per look would take 40 seconds.
    await until(() => provider.sent.length === 20);
  }, 30_000);

  test("plans the next pass when every provider is down", async () => {
    const down = testProvider({ fail: () => new ProviderError("down", "503", true) });
    const { queue, store, mail } = setup("down", down);
    const { data } = await mail.send(valid);
    await queue.work(mail.processJob);
    await until(async () => (await store.emails.get(data?.id as string))?.attempts === 1);
    const [, next] = await rows("down");
    expect(next?.state).toBe("created");
    expect(next?.wait).toBeCloseTo(60, 0);
  }, 30_000);

  test("keeps a job scheduled in months until its date", async () => {
    const { mail } = setup("far");
    await mail.send({ ...valid, scheduledAt: new Date(Date.now() + 90 * 86_400_000) });
    const [job] = await rows("far");
    expect(job?.wait).toBeCloseTo(90 * 86_400, -2);
    expect(job?.kept).toBeGreaterThan(86_400);
  }, 30_000);

  test("ignores a second job with the same id", async () => {
    const { queue } = setup("twice");
    const job = { message: { id: "x" }, pass: 0, attempts: 0 } as unknown as SendJob;
    const id = crypto.randomUUID();
    await queue.add(job, { id, delaySeconds: 0 });
    await queue.add(job, { id, delaySeconds: 0 });
    expect(await rows("twice")).toHaveLength(1);
  }, 30_000);

  test("delivers the job again when the worker fails", async () => {
    const { queue, mail } = setup("retry");
    await mail.send(valid);
    let calls = 0;
    await queue.work(async () => {
      calls++;
      throw new Error("database down");
    });
    await until(() => calls === 1);
    await until(async () => (await rows("retry"))[0]?.state === "retry");
  }, 30_000);
});
