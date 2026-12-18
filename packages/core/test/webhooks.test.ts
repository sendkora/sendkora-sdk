import { describe, expect, test } from "bun:test";
import { createSendkora } from "../src/client.ts";
import { memoryStore } from "../src/memory.ts";
import { testProvider } from "../src/providers/test.ts";
import type { NormalizedEvent } from "../src/types.ts";

const SECRET = "whsec_test";

function setup(onEvent?: (event: NormalizedEvent) => void) {
  const store = memoryStore();
  const mail = createSendkora({
    mode: "production",
    providers: [testProvider({ webhookSecret: SECRET })],
    routes: { transactional: { providers: ["test"] } },
    retryDelays: [0],
    store,
    ...(onEvent ? { onEvent } : {}),
  });
  return { mail, store };
}

const webhook = (
  body: unknown,
  options: { path?: string; secret?: string; method?: string } = {},
) =>
  new Request(`https://app.example.com${options.path ?? "/api/webhooks/test"}`, {
    method: options.method ?? "POST",
    headers: options.secret === "" ? {} : { authorization: `Bearer ${options.secret ?? SECRET}` },
    ...(options.method === "GET" ? {} : { body: JSON.stringify(body) }),
  });

const bounce = (emailId: string) => [
  {
    type: "bounced",
    recipient: "x@y.io",
    emailId,
    occurredAt: "2026-12-18T10:00:00.000Z",
    reason: "mailbox does not exist",
    dedupeKey: `bounce-${emailId}`,
  },
];

describe("webhooks.handle", () => {
  test("refuses an unsigned webhook", async () => {
    const { mail } = setup();
    expect((await mail.webhooks.handle(webhook([], { secret: "" }))).status).toBe(401);
    expect((await mail.webhooks.handle(webhook([], { secret: "wrong" }))).status).toBe(401);
  });

  test("answers 404 for an unknown provider and 405 for GET", async () => {
    const { mail } = setup();
    expect((await mail.webhooks.handle(webhook([], { path: "/webhooks/ghost" }))).status).toBe(404);
    expect((await mail.webhooks.handle(webhook([], { method: "GET" }))).status).toBe(405);
  });

  test("finds the provider in a query parameter too", async () => {
    const { mail } = setup();
    const response = await mail.webhooks.handle(
      webhook([], { path: "/api/email-events?provider=test" }),
    );
    expect(response.status).toBe(200);
  });

  test("answers 400 for a body it cannot read", async () => {
    const { mail } = setup();
    const request = new Request("https://app.example.com/webhooks/test", {
      method: "POST",
      headers: { authorization: `Bearer ${SECRET}` },
      body: "not json",
    });
    expect((await mail.webhooks.handle(request)).status).toBe(400);
  });

  test("applies a webhook received twice only once", async () => {
    const seen: NormalizedEvent[] = [];
    const { mail, store } = setup((event) => {
      seen.push(event);
    });
    const { data } = await mail.send({ from: "a@x.io", to: "x@y.io", subject: "S", text: "T" });
    const first = await mail.webhooks.handle(webhook(bounce(data?.id as string)));
    expect(await first.json()).toEqual({ received: 1 });
    await mail.webhooks.handle(webhook(bounce(data?.id as string)));
    expect(seen).toHaveLength(1);
    expect(seen[0]?.provider).toBe("test");
    expect((await store.emails.get(data?.id as string))?.events).toHaveLength(1);
    expect(await store.suppressed(["x@y.io"])).toEqual(["x@y.io"]);
  });

  test("suppresses a bounced address under the tenant of its email", async () => {
    const { mail, store } = setup();
    const { data } = await mail.send({
      from: "a@x.io",
      to: "x@y.io",
      subject: "S",
      text: "T",
      tenant: "t1",
    });
    await mail.webhooks.handle(webhook(bounce(data?.id as string)));
    expect(await store.suppressed(["x@y.io"], "t1")).toEqual(["x@y.io"]);
    expect(await store.suppressed(["x@y.io"], "t2")).toEqual([]);
  });

  test("answers 500 without details when the store fails", async () => {
    const store = memoryStore();
    const mail = createSendkora({
      mode: "production",
      providers: [testProvider({ webhookSecret: SECRET })],
      store: {
        ...store,
        applyEvent: async () => {
          throw new Error("database down: postgres://user:pass@db");
        },
      },
      logger: { warn: () => {} },
    });
    const response = await mail.webhooks.handle(webhook(bounce("e1")));
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("postgres");
  });
});

describe("webhooks.handle after a failure", () => {
  test("a suppression that failed is applied when the provider retries", async () => {
    const store = memoryStore();
    let failures = 1;
    const flaky = {
      ...store,
      async suppress(entry: Parameters<typeof store.suppress>[0]) {
        if (failures-- > 0) throw new Error("database down");
        return store.suppress(entry);
      },
    };
    const mail = createSendkora({
      mode: "production",
      providers: [testProvider({ webhookSecret: SECRET })],
      store: flaky,
      logger: { warn: () => {} },
    });
    expect((await mail.webhooks.handle(webhook(bounce("e1")))).status).toBe(500);
    expect((await mail.webhooks.handle(webhook(bounce("e1")))).status).toBe(200);
    expect(await store.suppressed(["x@y.io"])).toEqual(["x@y.io"]);
  });

  test("an onEvent error is logged, masked, and the webhook still answers 200", async () => {
    const warnings: string[] = [];
    const mail = createSendkora({
      mode: "production",
      providers: [testProvider({ webhookSecret: SECRET })],
      store: memoryStore(),
      onEvent: () => {
        throw new Error(`app bug ${SECRET}`);
      },
      logger: { warn: (message) => warnings.push(message) },
    });
    expect((await mail.webhooks.handle(webhook(bounce("e2")))).status).toBe(200);
    expect(warnings.some((each) => each.includes("app bug"))).toBe(true);
    expect(warnings.join(" ")).not.toContain(SECRET);
  });
});
