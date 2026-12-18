import { describe, expect, test } from "bun:test";
import { brevo } from "../src/providers/brevo.ts";
import type { DnsRecord } from "../src/types.ts";
import { message, rejection, replies } from "./helpers.ts";

describe("Brevo: sending", () => {
  test("builds the send payload", async () => {
    const api = replies([201, { messageId: "<m1@brevo>" }]);
    const result = await brevo({ apiKey: "KEY123", fetch: api.fetch }).send(
      message({
        bcc: ["bcc@example.com"],
        headers: { "X-Custom": "1" },
        attachments: [
          { filename: "a.txt", content: new Uint8Array([104, 105]), contentType: "text/plain" },
        ],
      }),
    );
    expect(result.providerMessageId).toBe("m1@brevo");
    expect(api.calls[0]?.url).toBe("https://api.brevo.com/v3/smtp/email");
    expect(api.calls[0]?.headers.get("api-key")).toBe("KEY123");
    expect(api.sent()).toMatchObject({
      sender: { email: "hello@acme.com", name: "Acme" },
      to: [{ email: "bob@example.com" }, { email: "alice@example.com", name: "Alice" }],
      cc: [{ email: "cc@example.com" }],
      bcc: [{ email: "bcc@example.com" }],
      replyTo: { email: "reply@acme.com" },
      subject: "Hi",
      htmlContent: "<p>Hi</p>",
      textContent: "Hi",
      attachment: [{ name: "a.txt", content: "aGk=" }],
      headers: { "X-Custom": "1", "X-Sendkora-Email-ID": "email_1", "X-Mailin-custom": "email_1" },
    });
  });

  test("declares no inline images and a single Reply-To, so the route picks another provider", () => {
    const provider = brevo({ apiKey: "k" });
    expect(provider.capabilities.inlineImages).toBe(false);
    expect(provider.capabilities.multipleReplyTo).toBe(false);
    expect(provider.kinds).toEqual(["transactional", "marketing"]);
  });

  test("maps statuses and never shows the key", async () => {
    for (const [status, code, temporary] of [
      [401, "brevo_auth_failed", false],
      [429, "brevo_unavailable", true],
      [503, "brevo_unavailable", true],
      [400, "brevo_rejected", false],
    ] as const) {
      const provider = brevo({
        apiKey: "KEY123",
        fetch: replies([status, { message: "bad KEY123" }]).fetch,
      });
      const error = await rejection(provider.send(message()));
      expect(error).toMatchObject({ code, temporary });
      expect(error.message).not.toContain("KEY123");
    }
    const down = brevo({
      apiKey: "KEY123",
      fetch: (async () => {
        throw new Error("socket hang up KEY123");
      }) as unknown as typeof fetch,
    });
    const error = await rejection(down.send(message()));
    expect(error).toMatchObject({ code: "brevo_unavailable", temporary: true });
    expect(error.message).not.toContain("KEY123");
  });
});

describe("Brevo: webhooks", () => {
  const provider = brevo({ apiKey: "k", webhookSecret: "whsec" });
  const bearer = (value: string | null) => new Headers(value ? { authorization: value } : {});
  const item = (overrides: Record<string, unknown>) => ({
    email: "Bob@Example.com",
    "message-id": "<m1@brevo>",
    "X-Mailin-custom": "email_1",
    ts_event: 1_700_000_000,
    ...overrides,
  });
  const parse = (body: unknown) => provider.parseWebhook?.(JSON.stringify(body));

  test("accepts the configured Bearer token only", async () => {
    expect(await provider.verifyWebhook?.(bearer("Bearer whsec"), "{}")).toBe(true);
    expect(await provider.verifyWebhook?.(bearer("Bearer nope"), "{}")).toBe(false);
    expect(await provider.verifyWebhook?.(bearer(null), "{}")).toBe(false);
    expect(await brevo({ apiKey: "k" }).verifyWebhook?.(bearer("Bearer whsec"), "{}")).toBe(false);
  });

  test("maps the events of one recipient", async () => {
    expect(await parse(item({ event: "delivered" }))).toMatchObject([
      {
        type: "delivered",
        recipient: "bob@example.com",
        emailId: "email_1",
        providerMessageId: "m1@brevo",
        occurredAt: new Date(1_700_000_000_000),
      },
    ]);
    for (const [event, type] of [
      ["hard_bounce", "bounced"],
      ["HARD_BOUNCE", "bounced"],
      ["blocked", "bounced"],
      ["soft_bounce", "soft_bounced"],
      ["deferred", "delayed"],
      ["spam", "complained"],
      ["unsubscribed", "unsubscribed"],
    ] as const)
      expect((await parse(item({ event, reason: "why" })))?.[0]?.type).toBe(type);
  });

  test("reads a batch, skips unknown events and junk", async () => {
    const events = await parse([item({ event: "delivered" }), item({ event: "request" }), 42]);
    expect(events).toHaveLength(1);
    const again = await parse([item({ event: "delivered" })]);
    expect(again?.[0]?.dedupeKey).toBe(events?.[0]?.dedupeKey);
  });
});

describe("Brevo: domains", () => {
  const dns = {
    dns_records: {
      brevo_code: { type: "TXT", host_name: "@", value: "brevo-code:abc", status: false },
      dkim1Record: {
        type: "CNAME",
        host_name: "brevo1._domainkey",
        value: "b1.acme-com.dkim.brevo.com",
      },
      dmarc_record: { type: "TXT", host_name: "_dmarc", value: "v=DMARC1; p=none" },
    },
  };
  const records: DnsRecord[] = [
    { purpose: "verification", type: "TXT", name: "acme.com", value: "brevo-code:abc" },
    {
      purpose: "dkim",
      type: "CNAME",
      name: "brevo1._domainkey.acme.com",
      value: "b1.acme-com.dkim.brevo.com",
    },
  ];

  test("declares the domain, or reads it back when it exists", async () => {
    const created = replies([201, { id: 1, ...dns }]);
    expect(await brevo({ apiKey: "k", fetch: created.fetch }).domains?.add("acme.com")).toEqual({
      providerDomainId: "acme.com",
      records,
    });
    expect(created.calls[0]?.url).toBe("https://api.brevo.com/v3/senders/domains");
    expect(created.sent()).toEqual({ name: "acme.com" });
    const again = replies(
      [400, { code: "duplicate_parameter", message: "Domain already exists" }],
      [200, dns],
    );
    expect(
      (await brevo({ apiKey: "k", fetch: again.fetch }).domains?.add("acme.com"))?.records,
    ).toEqual(records);
    expect(again.calls[1]?.url).toBe("https://api.brevo.com/v3/senders/domains/acme.com");
  });

  test("verifies once Brevo authenticated the domain", async () => {
    const api = replies([200, {}], [200, { verified: true, authenticated: true }]);
    expect(
      await brevo({ apiKey: "k", fetch: api.fetch }).domains?.verify("acme.com", "acme.com"),
    ).toBe(true);
    expect(api.calls.map((call) => [call.method, call.url])).toEqual([
      ["PUT", "https://api.brevo.com/v3/senders/domains/acme.com/authenticate"],
      ["GET", "https://api.brevo.com/v3/senders/domains/acme.com"],
    ]);
    const pending = replies(
      [400, { message: "not yet" }],
      [200, { verified: true, authenticated: false }],
    );
    expect(
      await brevo({ apiKey: "k", fetch: pending.fetch }).domains?.verify("acme.com", "acme.com"),
    ).toBe(false);
  });
});
