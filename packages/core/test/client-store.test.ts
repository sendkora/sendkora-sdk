import { describe, expect, test } from "bun:test";
import { createSendkora } from "../src/client.ts";
import { memoryStore } from "../src/memory.ts";
import type { SendInput } from "../src/message.ts";
import { testProvider } from "../src/providers/test.ts";

const valid: SendInput = { from: "a@x.io", to: "b@y.io", subject: "S", text: "T" };

function setup(options: { warn?: (message: string) => void; withStore?: boolean } = {}) {
  const provider = testProvider();
  const store = memoryStore();
  const mail = createSendkora({
    mode: "production",
    providers: [provider],
    routes: { transactional: { providers: ["test"] } },
    retryDelays: [0],
    ...(options.withStore === false ? {} : { store }),
    logger: { warn: options.warn ?? (() => {}) },
  });
  return { provider, store, mail };
}

describe("send with a store", () => {
  test("sends once for one idempotency key", async () => {
    const { provider, mail } = setup();
    const first = await mail.send({ ...valid, idempotencyKey: "order-1" });
    const second = await mail.send({ ...valid, idempotencyKey: "order-1" });
    expect(second.data?.id).toBe(first.data?.id as string);
    expect(provider.sent).toHaveLength(1);
  });

  test("skips the email when every recipient is suppressed", async () => {
    const { provider, store, mail } = setup();
    await store.suppress({ address: "b@y.io", reason: "bounced" });
    const { data } = await mail.send({ ...valid, to: "B <B@y.io>" });
    expect(data).toMatchObject({
      status: "skipped",
      skipped: [{ address: "b@y.io", reason: "suppressed" }],
    });
    expect(provider.sent).toHaveLength(0);
    expect((await store.emails.get(data?.id as string))?.status).toBe("skipped");
  });

  test("drops a suppressed cc and sends to the others", async () => {
    const { provider, store, mail } = setup();
    await store.suppress({ address: "c@y.io", reason: "complained" });
    const { data } = await mail.send({ ...valid, cc: ["c@y.io", "d@y.io"] });
    expect(data?.status).toBe("sent");
    expect(data?.skipped).toEqual([{ address: "c@y.io", reason: "suppressed" }]);
    expect(provider.sent[0]?.cc).toEqual(["d@y.io"]);
    const saved = await store.emails.get(data?.id as string);
    expect(saved?.recipients.map((each) => [each.address, each.status])).toEqual([
      ["b@y.io", "sent"],
      ["c@y.io", "skipped"],
      ["d@y.io", "sent"],
    ]);
    expect(saved?.provider).toBe("test");
  });

  test("records an address once even when it is in to and in cc", async () => {
    const { store, mail } = setup();
    const { data } = await mail.send({ ...valid, to: ["b@y.io", "B <B@y.io>"], cc: "b@y.io" });
    const saved = await store.emails.get(data?.id as string);
    expect(saved?.recipients.map((each) => [each.address, each.type])).toEqual([["b@y.io", "to"]]);
  });

  test("records a failed email for the failures list", async () => {
    const store = memoryStore();
    const mail = createSendkora({ mode: "production", store, logger: { warn() {} } });
    const { error } = await mail.send(valid);
    expect(error?.name).toBe("no_provider");
    expect(await store.failures()).toHaveLength(1);
  });

  test("warns once in production without a store", () => {
    const warnings: string[] = [];
    setup({ withStore: false, warn: (message) => warnings.push(message) });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("store");
  });

  test("purges after the retention period", async () => {
    const { store, mail } = setup();
    await mail.send(valid);
    expect(await mail.purge({ retentionDays: 30 })).toBe(0);
    expect(await mail.purge({ retentionDays: -1 })).toBe(1);
    expect(await store.emails.list()).toHaveLength(0);
  });
});

describe("send never throws", () => {
  test("a store outage returns internal_error, masked", async () => {
    const store = memoryStore();
    const mail = createSendkora({
      mode: "production",
      providers: [testProvider({ apiKey: "KEY-1" })],
      routes: { transactional: { providers: ["test"] } },
      store: {
        ...store,
        suppressed: async () => {
          throw new Error("connection refused KEY-1");
        },
      },
      logger: { warn: () => {} },
    });
    const { data, error } = await mail.send(valid);
    expect(data).toBeNull();
    expect(error).toMatchObject({ name: "internal_error", statusCode: 500 });
    expect(error?.message).not.toContain("KEY-1");
  });

  test("lists the cc left out when nobody remains in to", async () => {
    const { provider, store, mail } = setup();
    await store.suppress({ address: "b@y.io", reason: "bounced" });
    const { data } = await mail.send({ ...valid, cc: "c@y.io" });
    expect(data?.status).toBe("skipped");
    expect(data?.skipped).toEqual([
      { address: "b@y.io", reason: "suppressed" },
      { address: "c@y.io", reason: "no_recipient" },
    ]);
    expect(provider.sent).toHaveLength(0);
  });
});
