import { describe, expect, test } from "bun:test";
import { createSendkora, type SendkoraOptions } from "../src/client.ts";
import { memoryStore } from "../src/memory.ts";
import type { SendInput } from "../src/message.ts";
import { readToken, signToken } from "../src/preferences.ts";
import { testProvider } from "../src/providers/test.ts";

const SECRET = "s".repeat(32);
const URL_BASE = "https://app.test/unsubscribe";
const news: SendInput = {
  from: "a@x.io",
  to: "b@y.io",
  subject: "News",
  text: "T",
  category: "product-news",
};

function setup(overrides: Partial<SendkoraOptions> = {}) {
  const provider = testProvider({ webhookSecret: "w" });
  const store = memoryStore();
  const mail = createSendkora({
    mode: "production",
    providers: [provider],
    routes: { transactional: { providers: ["test"] }, marketing: { providers: ["test"] } },
    retryDelays: [0],
    store,
    preferences: {
      categories: [
        { id: "security", kind: "transactional", required: true },
        { id: "receipts", kind: "transactional" },
        { id: "product-news", kind: "marketing" },
        { id: "digest", kind: "marketing", default: false },
      ],
      unsubscribeUrl: URL_BASE,
      secret: SECRET,
    },
    logger: { warn: () => {} },
    ...overrides,
  });
  return { provider, store, mail };
}

const tokenOf = (url: string) => new URL(url).searchParams.get("token") as string;
const oneClick = (url: string) =>
  new Request(url, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: "List-Unsubscribe=One-Click",
  });

describe("unsubscribe tokens", () => {
  test("read back what was signed", async () => {
    const token = await signToken(SECRET, { address: "b@y.io", category: "digest", tenant: "t1" });
    expect(await readToken(SECRET, token)).toEqual({
      address: "b@y.io",
      category: "digest",
      tenant: "t1",
    });
  });

  test("refuse a changed token, another secret or garbage", async () => {
    const token = await signToken(SECRET, { address: "b@y.io" });
    const [payload, signature] = token.split(".") as [string, string];
    const forged = `${btoa(JSON.stringify({ a: "other@y.io" })).replace(/=+$/, "")}.${signature}`;
    expect(await readToken(SECRET, forged)).toBeNull();
    expect(await readToken("t".repeat(32), token)).toBeNull();
    expect(await readToken(SECRET, `${payload}.`)).toBeNull();
    expect(await readToken(SECRET, "not-a-token")).toBeNull();
    expect(await readToken(SECRET, "")).toBeNull();
  });
});

describe("configuration", () => {
  test("refuses preferences without a store, a short secret or an unknown kind", () => {
    const base = setup().mail;
    expect(base.preferences).toBeDefined();
    expect(() => setup({ store: undefined })).toThrow(/store/);
    expect(() =>
      setup({ preferences: { categories: [], unsubscribeUrl: URL_BASE, secret: "short" } }),
    ).toThrow(/secret/);
    expect(() =>
      setup({
        preferences: {
          categories: [{ id: "x", kind: "newsletter" as "marketing" }],
          unsubscribeUrl: URL_BASE,
          secret: SECRET,
        },
      }),
    ).toThrow(/kind/);
    expect(() =>
      setup({
        preferences: {
          categories: [
            { id: "x", kind: "marketing" },
            { id: "x", kind: "marketing" },
          ],
          unsubscribeUrl: URL_BASE,
          secret: SECRET,
        },
      }),
    ).toThrow(/twice/);
  });

  test("wants an https unsubscribe address in production", () => {
    expect(() =>
      setup({
        preferences: {
          categories: [{ id: "x", kind: "marketing" }],
          unsubscribeUrl: "http://app.test/unsubscribe",
          secret: SECRET,
        },
      }),
    ).toThrow(/https/);
  });

  test("warns when marketing goes out without preferences", () => {
    const warnings: string[] = [];
    setup({ preferences: undefined, logger: { warn: (text) => warnings.push(text) } });
    expect(warnings.some((text) => text.includes("unsubscribe"))).toBe(true);
  });
});

describe("send with preferences", () => {
  test("takes the kind of the category and adds the one-click headers", async () => {
    const { provider, mail } = setup();
    const { data } = await mail.send(news);
    expect(data?.status).toBe("sent");
    const sent = provider.sent[0];
    expect(sent?.kind).toBe("marketing");
    const link = /^<(.+)>$/.exec(sent?.headers["List-Unsubscribe"] ?? "")?.[1] as string;
    expect(link.startsWith(`${URL_BASE}?token=`)).toBe(true);
    expect(sent?.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    expect(await readToken(SECRET, tokenOf(link))).toEqual({
      address: "b@y.io",
      category: "product-news",
    });
  });

  test("replaces an unsubscribe header set by the app", async () => {
    const { provider, mail } = setup();
    await mail.send({ ...news, headers: { "list-unsubscribe": "<https://evil.test>" } });
    const names = Object.keys(provider.sent[0]?.headers ?? {}).map((name) => name.toLowerCase());
    expect(names.filter((name) => name === "list-unsubscribe")).toHaveLength(1);
  });

  test("refuses an unknown category, a contrary kind and marketing without a category", async () => {
    const { mail } = setup();
    expect((await mail.send({ ...news, category: "nope" })).error?.message).toMatch(/nope/);
    expect((await mail.send({ ...news, kind: "transactional" })).error?.name).toBe(
      "validation_error",
    );
    const bare = { ...news, category: undefined, kind: "marketing" as const };
    expect((await mail.send(bare)).error?.message).toMatch(/category/);
  });

  test("skips a recipient who unsubscribed, never a required category", async () => {
    const { provider, store, mail } = setup();
    await store.setPreference({ address: "b@y.io", category: "product-news", subscribed: false });
    await store.setPreference({ address: "b@y.io", category: "security", subscribed: false });
    const skipped = await mail.send(news);
    expect(skipped.data).toMatchObject({
      status: "skipped",
      skipped: [{ address: "b@y.io", reason: "preference" }],
    });
    const stored = await store.emails.get(skipped.data?.id as string);
    expect(stored?.recipients[0]).toMatchObject({ status: "skipped", reason: "preference" });
    const security = await mail.send({ ...news, category: "security" });
    expect(security.data?.status).toBe("sent");
    expect(provider.sent).toHaveLength(1);
  });

  test("drops an unsubscribed cc of a transactional email and sends to the others", async () => {
    const { provider, store, mail } = setup();
    await store.setPreference({ address: "c@y.io", category: "receipts", subscribed: false });
    const { data } = await mail.send({ ...news, category: "receipts", cc: ["c@y.io", "d@y.io"] });
    expect(data?.skipped).toEqual([{ address: "c@y.io", reason: "preference" }]);
    expect(provider.sent[0]?.cc).toEqual(["d@y.io"]);
    expect(provider.sent[0]?.headers["List-Unsubscribe"]).toBeUndefined();
  });

  test("sends an opt-in category only to those who said yes, per tenant first", async () => {
    const { provider, store, mail } = setup();
    const digest = { ...news, category: "digest" };
    expect((await mail.send(digest)).data?.skipped).toEqual([
      { address: "b@y.io", reason: "preference" },
    ]);
    await store.setPreference({ address: "b@y.io", category: "digest", subscribed: true });
    expect((await mail.send(digest)).data?.status).toBe("sent");
    await store.setPreference({
      address: "b@y.io",
      tenant: "t1",
      category: "digest",
      subscribed: false,
    });
    expect((await mail.send({ ...digest, tenant: "t1" })).data?.status).toBe("skipped");
    expect((await mail.send({ ...digest, tenant: "t2" })).data?.status).toBe("sent");
    expect(provider.sent).toHaveLength(2);
  });

  test("returns the preference reason on an idempotent replay", async () => {
    const { store, mail } = setup();
    await store.setPreference({ address: "b@y.io", category: "product-news", subscribed: false });
    await mail.send({ ...news, idempotencyKey: "k" });
    expect((await mail.send({ ...news, idempotencyKey: "k" })).data?.skipped).toEqual([
      { address: "b@y.io", reason: "preference" },
    ]);
  });
});

describe("mail.preferences", () => {
  test("one click unsubscribes from the category of the link", async () => {
    const { store, mail } = setup();
    const url = await mail.preferences?.url({ address: "B@y.io", category: "product-news" });
    const answer = await mail.preferences?.handle(oneClick(url as string));
    expect(answer?.status).toBe(200);
    expect((await mail.send(news)).data?.status).toBe("skipped");
    const rows = await store.preferences({ addresses: ["b@y.io"] });
    expect(rows.map((row) => [row.category, row.subscribed])).toEqual([["product-news", false]]);
  });

  test("one click without a category unsubscribes from every optional marketing category", async () => {
    const { store, mail } = setup({});
    const url = await mail.preferences?.url({ address: "b@y.io", tenant: "t1" });
    await mail.preferences?.handle(oneClick(url as string));
    const rows = await store.preferences({ addresses: ["b@y.io"], tenant: "t1" });
    expect(rows.map((row) => [row.category, row.tenant, row.subscribed]).sort()).toEqual([
      ["digest", "t1", false],
      ["product-news", "t1", false],
    ]);
  });

  test("answers 400 to a forged token and 405 to a GET", async () => {
    const { mail } = setup();
    const url = await mail.preferences?.url({ address: "b@y.io", category: "digest" });
    const forged = (url as string).replace(/token=[^.]+/, "token=eyJhIjoieEB5LmlvIn0");
    expect((await mail.preferences?.handle(oneClick(forged)))?.status).toBe(400);
    expect((await mail.preferences?.handle(new Request(url as string)))?.status).toBe(405);
  });

  test("reads and saves the preference center", async () => {
    const { mail } = setup();
    const url = (await mail.preferences?.url({ address: "b@y.io" })) as string;
    const token = tokenOf(url);
    const before = await mail.preferences?.get(token);
    expect(before?.address).toBe("b@y.io");
    expect(before?.categories.map((each) => [each.id, each.subscribed, each.required])).toEqual([
      ["security", true, true],
      ["receipts", true, false],
      ["product-news", true, false],
      ["digest", false, false],
    ]);
    const form = new FormData();
    for (const id of ["security", "receipts", "product-news", "digest"])
      form.append("category", id);
    form.append("subscribed", "digest");
    form.append("subscribed", "receipts");
    const after = await mail.preferences?.update(token, form);
    expect(after?.categories.map((each) => [each.id, each.subscribed])).toEqual([
      ["security", true],
      ["receipts", true],
      ["product-news", false],
      ["digest", true],
    ]);
    const partial = await mail.preferences?.update(token, { "product-news": true, unknown: false });
    expect(partial?.categories.find((each) => each.id === "product-news")?.subscribed).toBe(true);
    expect(await mail.preferences?.get("bad")).toBeNull();
    expect(await mail.preferences?.update("bad", {})).toBeNull();
  });

  test("a form post saves and redirects back to the page", async () => {
    const { mail } = setup();
    const url = (await mail.preferences?.url({ address: "b@y.io" })) as string;
    const form = new FormData();
    form.append("category", "digest");
    form.append("subscribed", "digest");
    const answer = await mail.preferences?.handle(new Request(url, { method: "POST", body: form }));
    expect(answer?.status).toBe(303);
    const location = new URL(answer?.headers.get("location") as string);
    expect(location.searchParams.get("token")).toBe(tokenOf(url));
    expect(location.searchParams.get("saved")).toBe("1");
    const state = await mail.preferences?.get(tokenOf(url));
    expect(state?.categories.find((each) => each.id === "digest")?.subscribed).toBe(true);
  });

  test("refuses a link for an unknown category", async () => {
    const { mail } = setup();
    await expect(mail.preferences?.url({ address: "b@y.io", category: "nope" })).rejects.toThrow(
      /nope/,
    );
  });

  test("a provider's unsubscribed event unsubscribes from the email's category", async () => {
    const { store, mail } = setup();
    const { data } = await mail.send(news);
    const body = JSON.stringify([
      {
        type: "unsubscribed",
        emailId: data?.id,
        recipient: "b@y.io",
        occurredAt: "2026-12-21T10:00:00.000Z",
        dedupeKey: "u1",
      },
    ]);
    const answer = await mail.webhooks.handle(
      new Request("https://app.test/webhooks/test", {
        method: "POST",
        headers: { authorization: "Bearer w" },
        body,
      }),
    );
    expect(answer.status).toBe(200);
    const rows = await store.preferences({ addresses: ["b@y.io"], category: "product-news" });
    expect(rows[0]?.subscribed).toBe(false);
  });
});

describe("review fixes", () => {
  test("redirects a form post to the configured page, not the address the server saw", async () => {
    const { mail } = setup();
    const url = (await mail.preferences?.url({ address: "b@y.io" })) as string;
    const internal = url.replace("https://app.test", "http://10.0.0.5:3000");
    const form = new FormData();
    form.append("category", "digest");
    const answer = await mail.preferences?.handle(
      new Request(internal, { method: "POST", body: form }),
    );
    const location = new URL(answer?.headers.get("location") as string);
    expect(location.origin + location.pathname).toBe(URL_BASE);
    expect(location.searchParams.get("token")).toBe(tokenOf(url));
    const custom = await mail.preferences?.handle(
      new Request(internal, { method: "POST", body: form }),
      { redirectTo: "/settings/emails" },
    );
    expect(custom?.headers.get("location")).toStartWith("https://app.test/settings/emails?token=");
  });

  test("a post that is neither one click nor a form changes nothing", async () => {
    const { store, mail } = setup();
    const url = (await mail.preferences?.url({
      address: "b@y.io",
      category: "product-news",
    })) as string;
    const answer = await mail.preferences?.handle(
      new Request(url, { method: "POST", body: new FormData() }),
    );
    expect(answer?.status).toBe(400);
    expect(await store.preferences({ addresses: ["b@y.io"] })).toEqual([]);
  });

  test("refuses a required marketing category", () => {
    expect(() =>
      setup({
        preferences: {
          categories: [{ id: "promo", kind: "marketing", required: true }],
          unsubscribeUrl: URL_BASE,
          secret: SECRET,
        },
      }),
    ).toThrow(/marketing/);
  });

  test("a retried unsubscribed webhook does not undo a later resubscribe", async () => {
    const { store, mail } = setup();
    const { data } = await mail.send(news);
    const webhook = () =>
      mail.webhooks.handle(
        new Request("https://app.test/webhooks/test", {
          method: "POST",
          headers: { authorization: "Bearer w" },
          body: JSON.stringify([
            {
              type: "unsubscribed",
              emailId: data?.id,
              recipient: "b@y.io",
              occurredAt: "2026-12-21T10:00:00.000Z",
              dedupeKey: "u1",
            },
          ]),
        }),
      );
    await webhook();
    await store.setPreference({ address: "b@y.io", category: "product-news", subscribed: true });
    await webhook();
    const rows = await store.preferences({ addresses: ["b@y.io"], category: "product-news" });
    expect(rows[0]?.subscribed).toBe(true);
  });

  test("reads links signed with an older secret, signs with the first", async () => {
    const old = "o".repeat(32);
    const token = await signToken(old, { address: "b@y.io" });
    const { mail } = setup({
      preferences: {
        categories: [{ id: "news", kind: "marketing" }],
        unsubscribeUrl: URL_BASE,
        secret: [SECRET, old],
      },
    });
    expect((await mail.preferences?.get(token))?.address).toBe("b@y.io");
    const fresh = tokenOf((await mail.preferences?.url({ address: "b@y.io" })) as string);
    expect(await readToken(SECRET, fresh)).not.toBeNull();
    expect(() =>
      setup({
        preferences: {
          categories: [],
          unsubscribeUrl: URL_BASE,
          secret: [SECRET, "short"],
        },
      }),
    ).toThrow(/secret/);
  });
});
