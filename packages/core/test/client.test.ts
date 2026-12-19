import { afterEach, describe, expect, test } from "bun:test";
import { createElement } from "react";
import { createSendkora, renderLoader } from "../src/client.ts";
import type { SendInput } from "../src/message.ts";
import { testProvider } from "../src/providers/test.ts";
import { ProviderError } from "../src/types.ts";

const valid: SendInput = { from: "a@x.io", to: "b@y.io", subject: "S", text: "T" };
const nodeEnv = process.env.NODE_ENV;
afterEach(() => {
  process.env.NODE_ENV = nodeEnv;
});

describe("createSendkora", () => {
  test("refuses to start without a mode", () => {
    delete process.env.NODE_ENV;
    expect(() => createSendkora({})).toThrow(/mode/);
    process.env.NODE_ENV = "staging";
    expect(() => createSendkora({})).toThrow(/staging/);
  });

  test("takes the mode from NODE_ENV, the option first", () => {
    process.env.NODE_ENV = "production";
    expect(createSendkora({}).mode).toBe("production");
    expect(createSendkora({ mode: "test" }).mode).toBe("test");
  });

  test("refuses an invalid configuration", () => {
    expect(() =>
      createSendkora({ mode: "test", providers: [testProvider(), testProvider()] }),
    ).toThrow(/named "test"/);
    expect(() =>
      createSendkora({ mode: "test", routes: { transactional: { providers: ["ghost"] } } }),
    ).toThrow(/ghost/);
    expect(() =>
      createSendkora({
        mode: "test",
        providers: [testProvider({ kinds: ["transactional"] })],
        routes: { marketing: { providers: ["test"] } },
      }),
    ).toThrow(/marketing/);
  });
});

describe("send", () => {
  test("test mode keeps the email in the outbox", async () => {
    const provider = testProvider();
    const mail = createSendkora({
      mode: "test",
      providers: [provider],
      routes: { transactional: { providers: ["test"] } },
    });
    const { data, error } = await mail.send(valid);
    expect(error).toBeNull();
    expect(data?.status).toBe("sent");
    expect(mail.outbox[0]?.route).toEqual(["test"]);
    expect(mail.outbox[0]?.id).toBe(data?.id as string);
    expect(provider.sent).toHaveLength(0);
  });

  test("returns validation errors instead of throwing", async () => {
    const mail = createSendkora({ mode: "test" });
    const { data, error } = await mail.send({ ...valid, to: "nope" });
    expect(data).toBeNull();
    expect(error).toMatchObject({ name: "validation_error", statusCode: 422 });
  });

  test("fails over and never leaks the key", async () => {
    const broken = testProvider({
      name: "a",
      apiKey: "sk_live_123",
      fail: () => new ProviderError("a_rejected", "bad key sk_live_123", false),
    });
    const backup = testProvider({ name: "b" });
    const both = createSendkora({
      mode: "production",
      providers: [broken, backup],
      routes: { transactional: { providers: ["a", "b"] } },
      retryDelays: [0],
    });
    const sent = await both.send(valid);
    expect(sent.data?.provider).toBe("b");
    expect(backup.sent).toHaveLength(1);

    const alone = createSendkora({
      mode: "production",
      providers: [broken],
      routes: { transactional: { providers: ["a"] } },
      retryDelays: [0],
    });
    const failed = await alone.send(valid);
    expect(failed.error).toMatchObject({ name: "provider_error", statusCode: 502 });
    expect(failed.error?.message).not.toContain("sk_live_123");
  });

  test("a route without a capable provider sends nothing", async () => {
    const mail = createSendkora({ mode: "production", providers: [testProvider()] });
    expect((await mail.send(valid)).error).toMatchObject({ name: "no_provider", statusCode: 422 });
  });

  test("renders a React element to html and text", async () => {
    const mail = createSendkora({ mode: "test" });
    const { text, ...rest } = valid;
    await mail.send({ ...rest, react: createElement("p", null, "Your code: 482913") });
    expect(mail.outbox[0]?.html).toContain("482913");
    expect(mail.outbox[0]?.text).toContain("Your code: 482913");
  });

  test("missing dependency message names react-email", async () => {
    const saved = renderLoader.load;
    renderLoader.load = async () => null;
    try {
      const mail = createSendkora({ mode: "test" });
      const { text, ...rest } = valid;
      const { error } = await mail.send({ ...rest, react: createElement("p", null, "Hi") });
      expect(error?.name).toBe("missing_dependency");
      expect(error?.message).toBe(
        "Install react-email (or @react-email/render) to send `react` emails.",
      );
    } finally {
      renderLoader.load = saved;
    }
  });
});

describe("test mode agrees with production", () => {
  test("returns no_provider when no provider of the route can send the email", async () => {
    const mail = createSendkora({
      mode: "test",
      providers: [testProvider({ capabilities: { inlineImages: false } })],
      routes: { transactional: { providers: ["test"] } },
    });
    const { error } = await mail.send({
      ...valid,
      html: '<img src="cid:logo">',
      attachments: [{ filename: "logo.png", content: "aGk=", contentId: "logo" }],
    });
    expect(error).toMatchObject({ name: "no_provider", statusCode: 422 });
    expect(mail.outbox).toHaveLength(0);
  });
});
