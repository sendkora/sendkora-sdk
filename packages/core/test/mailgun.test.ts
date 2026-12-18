import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { mailgun } from "../src/providers/mailgun.ts";
import type { DnsRecord } from "../src/types.ts";
import { message, rejection, replies } from "./helpers.ts";

const keys = { apiKey: "KEY123", domain: "mg.acme.com" };
const form = (call: { body: string; headers: Headers } | undefined) =>
  new Response(call?.body, {
    headers: { "content-type": call?.headers.get("content-type") ?? "" },
  }).formData();

describe("Mailgun: sending", () => {
  test("posts a form to the messages endpoint", async () => {
    const api = replies([200, { id: "<abc@mg.acme.com>", message: "Queued. Thank you." }]);
    const result = await mailgun({ ...keys, fetch: api.fetch }).send(
      message({
        to: ["bob@example.com"],
        replyTo: ["r1@acme.com", "r2@acme.com"],
        headers: { "X-Custom": "1" },
        attachments: [
          { filename: "a.txt", content: new Uint8Array([104, 105]), contentType: "text/plain" },
          { filename: "logo.png", content: new Uint8Array([104, 105]), contentId: "<logo>" },
        ],
      }),
    );
    expect(result.providerMessageId).toBe("abc@mg.acme.com");
    expect(api.calls[0]?.url).toBe("https://api.mailgun.net/v3/mg.acme.com/messages");
    expect(api.calls[0]?.headers.get("authorization")).toBe(`Basic ${btoa("api:KEY123")}`);
    const sent = await form(api.calls[0]);
    expect(sent.get("from")).toBe("Acme <hello@acme.com>");
    expect(sent.getAll("to")).toEqual(["bob@example.com"]);
    expect(sent.getAll("cc")).toEqual(["cc@example.com"]);
    expect(sent.get("h:Reply-To")).toBe("r1@acme.com, r2@acme.com");
    expect(sent.get("h:X-Custom")).toBe("1");
    expect(sent.get("h:X-Sendkora-Email-ID")).toBe("email_1");
    expect(sent.get("v:sendkora_email_id")).toBe("email_1");
    expect(sent.get("o:tracking")).toBe("no");
    const attachment = sent.get("attachment") as File;
    expect([attachment.name, await attachment.text()]).toEqual(["a.txt", "hi"]);
    // Mailgun names an inline image by its file name: the html's cid:logo.
    expect((sent.getAll("inline") as File[]).map((file) => file.name)).toEqual(["logo"]);
  });

  test("uses the EU host for an EU domain", async () => {
    const api = replies([200, { id: "<x>" }]);
    await mailgun({ ...keys, region: "eu", fetch: api.fetch }).send(message());
    expect(api.calls[0]?.url).toBe("https://api.eu.mailgun.net/v3/mg.acme.com/messages");
  });

  test("maps statuses and never shows the key", async () => {
    for (const [status, code, temporary] of [
      [401, "mailgun_auth_failed", false],
      [429, "mailgun_unavailable", true],
      [500, "mailgun_unavailable", true],
      [400, "mailgun_rejected", false],
    ] as const) {
      const provider = mailgun({
        ...keys,
        fetch: replies([status, { message: "bad KEY123" }]).fetch,
      });
      const error = await rejection(provider.send(message()));
      expect(error).toMatchObject({ code, temporary });
      expect(error.message).not.toContain("KEY123");
    }
  });

  test("fails without a request when the domain is missing", async () => {
    const api = replies([200, {}]);
    const error = await rejection(
      mailgun({ apiKey: "k", domain: " ", fetch: api.fetch }).send(message()),
    );
    expect(error).toMatchObject({ code: "mailgun_auth_failed", temporary: false });
    expect(api.calls).toHaveLength(0);
  });
});

describe("Mailgun: webhooks", () => {
  const signingKey = "sign-key";
  const provider = mailgun({ ...keys, webhookSigningKey: signingKey });
  const signed = (
    event: Record<string, unknown>,
    timestamp = String(Math.floor(Date.now() / 1000)),
  ) => {
    const token = crypto.randomUUID();
    const signature = createHmac("sha256", signingKey)
      .update(timestamp + token)
      .digest("hex");
    return JSON.stringify({ signature: { timestamp, token, signature }, "event-data": event });
  };
  const event = (overrides: Record<string, unknown>) => ({
    id: "ev1",
    event: "delivered",
    recipient: "Bob@Example.com",
    timestamp: 1_700_000_000.5,
    message: { headers: { "message-id": "abc@mg.acme.com" } },
    "user-variables": { sendkora_email_id: "email_1" },
    ...overrides,
  });

  test("checks the HMAC of timestamp and token, and its age", async () => {
    expect(await provider.verifyWebhook?.(new Headers(), signed(event({})))).toBe(true);
    const tampered = JSON.parse(signed(event({})));
    tampered.signature.token = "other";
    expect(await provider.verifyWebhook?.(new Headers(), JSON.stringify(tampered))).toBe(false);
    expect(await provider.verifyWebhook?.(new Headers(), signed(event({}), "1700000000"))).toBe(
      false,
    );
    expect(await provider.verifyWebhook?.(new Headers(), "nope")).toBe(false);
    expect(await mailgun(keys).verifyWebhook?.(new Headers(), signed(event({})))).toBe(false);
  });

  test("maps the events", async () => {
    expect(await provider.parseWebhook?.(signed(event({})))).toMatchObject([
      {
        type: "delivered",
        recipient: "bob@example.com",
        emailId: "email_1",
        providerMessageId: "abc@mg.acme.com",
        occurredAt: new Date(1_700_000_000_500),
        dedupeKey: "mailgun:ev1",
      },
    ]);
    const failed = (severity: string) =>
      provider.parseWebhook?.(
        signed(
          event({ event: "failed", severity, "delivery-status": { message: "550 no such user" } }),
        ),
      );
    expect(await failed("permanent")).toMatchObject([
      { type: "bounced", reason: "550 no such user" },
    ]);
    expect((await failed("temporary"))?.[0]?.type).toBe("soft_bounced");
    expect((await provider.parseWebhook?.(signed(event({ event: "complained" }))))?.[0]?.type).toBe(
      "complained",
    );
    expect(await provider.parseWebhook?.(signed(event({ event: "accepted" })))).toEqual([]);
  });
});

describe("Mailgun: domains", () => {
  const domain = {
    domain: { name: "mg.acme.com", state: "unverified" },
    sending_dns_records: [
      {
        record_type: "TXT",
        name: "mg.acme.com",
        value: "v=spf1 include:mailgun.org ~all",
        valid: "unknown",
      },
      {
        record_type: "TXT",
        name: "k1._domainkey.mg.acme.com",
        value: "k=rsa; p=MIGf",
        valid: "unknown",
      },
      { record_type: "CNAME", name: "email.mg.acme.com", value: "mailgun.org", valid: "unknown" },
    ],
    receiving_dns_records: [
      { record_type: "MX", priority: "10", value: "mxa.mailgun.org", valid: "unknown" },
    ],
  };
  const records: DnsRecord[] = [
    { purpose: "spf", type: "TXT", name: "mg.acme.com", value: "v=spf1 include:mailgun.org ~all" },
    { purpose: "dkim", type: "TXT", name: "k1._domainkey.mg.acme.com", value: "k=rsa; p=MIGf" },
  ];

  test("declares the domain, or reads it back when it exists", async () => {
    const created = replies([200, domain]);
    expect(await mailgun({ ...keys, fetch: created.fetch }).domains?.add("mg.acme.com")).toEqual({
      providerDomainId: "mg.acme.com",
      records,
    });
    expect(created.calls[0]?.url).toBe("https://api.mailgun.net/v4/domains");
    expect((await form(created.calls[0])).get("name")).toBe("mg.acme.com");
    const again = replies([400, { message: "This domain name is already taken" }], [200, domain]);
    expect(
      (await mailgun({ ...keys, fetch: again.fetch }).domains?.add("mg.acme.com"))?.records,
    ).toEqual(records);
    expect(again.calls[1]?.url).toBe("https://api.mailgun.net/v4/domains/mg.acme.com");
  });

  test("verifies once Mailgun marks the domain active", async () => {
    const api = replies([200, { ...domain, domain: { state: "active" } }]);
    expect(
      await mailgun({ ...keys, fetch: api.fetch }).domains?.verify("mg.acme.com", "mg.acme.com"),
    ).toBe(true);
    expect([api.calls[0]?.method, api.calls[0]?.url]).toEqual([
      "PUT",
      "https://api.mailgun.net/v4/domains/mg.acme.com/verify",
    ]);
  });
});
