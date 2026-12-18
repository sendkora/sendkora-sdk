import { describe, expect, test } from "bun:test";
import { createSendkora } from "../src/client.ts";
import { testProvider } from "../src/providers/test.ts";

const input = {
  from: "Kauriks <no-reply@kauriks.com>",
  to: "awa@example.com",
  subject: `Code ${crypto.randomUUID()}`,
  html: "<p>482913</p>",
  tags: [{ name: "flow", value: "signup" }],
};

describe("development mode", () => {
  test("sends to Mailpit with the route the email would have taken", async () => {
    const bodies: Record<string, unknown>[] = [];
    const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      expect(String(url)).toBe("http://localhost:8025/api/v1/send");
      bodies.push(JSON.parse(String(init?.body)));
      return Response.json({ ID: "mp-1" });
    }) as typeof fetch;
    const real = testProvider({ name: "zeptomail" });
    const mail = createSendkora({
      mode: "development",
      providers: [real, testProvider({ name: "smtp" })],
      routes: { transactional: { providers: ["zeptomail", "smtp"] } },
      mailpit: { fetch: fakeFetch },
    });
    const { data, error } = await mail.send(input);
    expect(error).toBeNull();
    expect(data?.provider).toBe("mailpit");
    expect(bodies[0]).toMatchObject({
      From: { Email: "no-reply@kauriks.com", Name: "Kauriks" },
      To: [{ Email: "awa@example.com" }],
      HTML: "<p>482913</p>",
      Headers: { "X-Sendkora-Route": "zeptomail, smtp" },
      Tags: ["transactional", "flow.signup"],
    });
    expect(real.sent).toHaveLength(0);
  });

  test("never falls back to a real provider when Mailpit is down", async () => {
    const real = testProvider({ name: "zeptomail" });
    const mail = createSendkora({
      mode: "development",
      providers: [real],
      routes: { transactional: { providers: ["zeptomail"] } },
      mailpit: { url: "http://127.0.0.1:9" },
    });
    const { data, error } = await mail.send(input);
    expect(data).toBeNull();
    expect(error).toMatchObject({ name: "mailpit_unavailable", statusCode: 503 });
    expect(error?.message).toContain("http://127.0.0.1:9");
    expect(real.sent).toHaveLength(0);
  });

  const live = process.env.SENDKORA_TEST_MAILPIT;
  test.skipIf(!live)("delivers into a running Mailpit", async () => {
    const mail = createSendkora({ mode: "development", mailpit: { url: live as string } });
    const { error } = await mail.send(input);
    expect(error).toBeNull();
    const search = await fetch(
      `${live}/api/v1/search?query=${encodeURIComponent(`subject:"${input.subject}"`)}`,
    );
    const found = (await search.json()) as { messages: { Subject: string; Tags: string[] }[] };
    expect(found.messages[0]?.Subject).toBe(input.subject);
    expect(found.messages[0]?.Tags).toContain("flow.signup");
  });
});
