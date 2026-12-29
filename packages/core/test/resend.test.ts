import { describe, expect, test } from "bun:test";
import { resend, verifyResendSignature } from "../src/providers/resend.ts";
import { message, rejection, replies } from "./helpers.ts";

describe("Resend", () => {
  test("Bearer key, our id as a tag and as the idempotency key, inline images", async () => {
    const api = replies([200, { id: "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794" }]);
    const provider = resend({ apiKey: "re_k", fetch: api.fetch });
    const result = await provider.send(
      message({
        tags: [{ name: "plan", value: "pro" }],
        attachments: [
          { filename: "a.txt", content: new Uint8Array([104, 105]) },
          {
            filename: "logo.png",
            content: new Uint8Array([104, 105]),
            contentType: "image/png",
            contentId: "<logo>",
          },
        ],
      }),
    );
    expect(result.providerMessageId).toBe("49a3999c-0ce1-4ea6-ab68-afcd6dc2e794");
    expect(api.calls[0]?.url).toBe("https://api.resend.com/emails");
    expect(api.calls[0]?.headers.get("authorization")).toBe("Bearer re_k");
    expect(api.calls[0]?.headers.get("idempotency-key")).toBe("email_1");
    // Resend answers 403 without one, and not every runtime sends its own.
    expect(api.calls[0]?.headers.get("user-agent")).toBe("sendkora");
    expect(api.sent()).toMatchObject({
      from: "Acme <hello@acme.com>",
      to: ["bob@example.com", "Alice <alice@example.com>"],
      cc: ["cc@example.com"],
      reply_to: ["reply@acme.com"],
      tags: [
        { name: "sendkora_id", value: "email_1" },
        { name: "plan", value: "pro" },
      ],
      attachments: [
        { filename: "a.txt", content: "aGk=", content_type: "application/octet-stream" },
        { filename: "logo.png", content: "aGk=", content_type: "image/png", content_id: "logo" },
      ],
    });
    expect(api.sent()).not.toHaveProperty("bcc");
  });

  test("a refused key fails over at once, a quota or a rate limit is retried", async () => {
    const refused = resend({
      apiKey: "re_k",
      fetch: replies([401, { name: "validation_error", message: "API key re_k is invalid" }]).fetch,
    });
    expect(await rejection(refused.send(message()))).toEqual({
      code: "resend_auth_failed",
      temporary: false,
      message: "API key [redacted] is invalid",
    });
    const full = resend({
      apiKey: "re_k",
      fetch: replies([429, { name: "daily_quota_exceeded", message: "Quota" }]).fetch,
    });
    expect(await rejection(full.send(message()))).toMatchObject({
      code: "resend_unavailable",
      temporary: true,
    });
    expect(await rejection(resend({ apiKey: " " }).send(message()))).toMatchObject({
      code: "resend_auth_failed",
      temporary: false,
    });
  });

  test("the signature matches the documentation's test vector", async () => {
    const secret = "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw";
    const body = '{"test": 2432232314}';
    const good = "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=";
    const headers = (signature: string) =>
      new Headers({
        "svix-id": "msg_p5jXN8AQM9LWM0D4loKWxJek",
        "svix-timestamp": "1614265330",
        "svix-signature": signature,
      });
    expect(await verifyResendSignature(secret, headers(good), body, 1_614_265_330)).toBe(true);
    // While a secret is being replaced, both signatures come in the header.
    expect(
      await verifyResendSignature(secret, headers(`v1,AAAA ${good}`), body, 1_614_265_330),
    ).toBe(true);
    expect(await verifyResendSignature(secret, headers(good), body, 1_614_265_330 + 301)).toBe(
      false,
    );
    expect(await verifyResendSignature(secret, headers(good), `${body} `, 1_614_265_330)).toBe(
      false,
    );
    expect(await verifyResendSignature(secret, new Headers(), body, 1_614_265_330)).toBe(false);
    // Without a secret, nothing is accepted.
    expect(await resend({ apiKey: "k" }).verifyWebhook?.(headers(good), body)).toBe(false);
  });

  test("events: our id from the tag, one event per recipient, hard and soft bounces apart", async () => {
    const event = (type: string, data: object) =>
      JSON.stringify({
        type,
        created_at: "2026-11-22T23:41:12.126Z",
        data: {
          email_id: "56761188",
          to: ["Ada <Ada@x.com>"],
          tags: { sendkora_id: "email_1" },
          ...data,
        },
      });
    const parse = async (type: string, data: object = {}) =>
      (await resend({ apiKey: "k" }).parseWebhook?.(event(type, data))) ?? [];

    expect(await parse("email.delivered")).toEqual([
      {
        type: "delivered",
        recipient: "ada@x.com",
        emailId: "email_1",
        providerMessageId: "56761188",
        occurredAt: new Date("2026-11-22T23:41:12.126Z"),
        dedupeKey: "resend:56761188:email.delivered:2026-11-22T23:41:12.126Z:ada@x.com",
      },
    ]);
    expect((await parse("email.delivered", { to: ["a@x.com", "b@x.com"] })).length).toBe(2);
    const hard = await parse("email.bounced", {
      bounce: {
        type: "Permanent",
        message: "The mailbox does not exist.",
        diagnosticCode: ["smtp; 550 5.1.1 user unknown"],
      },
    });
    expect(hard[0]).toMatchObject({ type: "bounced", reason: "smtp; 550 5.1.1 user unknown" });
    for (const type of ["Transient", "Undetermined"])
      expect((await parse("email.bounced", { bounce: { type } }))[0]?.type).toBe("soft_bounced");
    // On Resend's own suppression list after a hard bounce or a complaint: never sent.
    const suppressed = await parse("email.suppressed", { suppressed: { message: "On the list" } });
    expect(suppressed[0]).toMatchObject({ type: "bounced", reason: "On the list" });
    const failed = await parse("email.failed", { failed: { reason: "reached_daily_quota" } });
    expect(failed[0]).toMatchObject({ type: "failed", reason: "reached_daily_quota" });
    expect((await parse("email.delivery_delayed"))[0]?.type).toBe("delayed");
    expect((await parse("email.complained"))[0]?.type).toBe("complained");
    expect(await parse("email.received")).toEqual([]);
    expect(await parse("contact.created")).toEqual([]);
  });
});

describe("Resend domains", () => {
  const record = (
    record: string,
    type: string,
    name: string,
    value: string,
    priority?: number,
  ) => ({
    record,
    type,
    name,
    value,
    ttl: "Auto",
    status: "not_started",
    ...(priority ? { priority } : {}),
  });
  const domain = (name: string, records: object[], status = "not_started") => ({
    id: "4dd369bc",
    name,
    status,
    records,
  });

  test("keeps the records needed to send, with their full names", async () => {
    const api = replies([
      201,
      domain("acme.com", [
        record("DKIM", "TXT", "resend._domainkey", "p=MIGf"),
        record("SPF", "MX", "send", "feedback-smtp.us-east-1.amazonses.com", 10),
        record("SPF", "TXT", "send", '"v=spf1 include:amazonses.com ~all"'),
        record("SPF", "CNAME", "mail", "send.forge.rmta.net"),
        record("Tracking", "CNAME", "links.acme.com", "links1.resend-dns.com"),
      ]),
    ]);
    const added = await resend({ apiKey: "k", fetch: api.fetch }).domains?.add("acme.com");
    expect(api.calls[0]?.url).toBe("https://api.resend.com/domains");
    expect(added).toEqual({
      providerDomainId: "4dd369bc",
      records: [
        { purpose: "dkim", type: "TXT", name: "resend._domainkey.acme.com", value: "p=MIGf" },
        {
          purpose: "return_path",
          type: "MX",
          name: "send.acme.com",
          value: "feedback-smtp.us-east-1.amazonses.com",
          priority: 10,
        },
        {
          purpose: "spf",
          type: "TXT",
          name: "send.acme.com",
          value: "v=spf1 include:amazonses.com ~all",
        },
        {
          purpose: "return_path",
          type: "CNAME",
          name: "mail.acme.com",
          value: "send.forge.rmta.net",
        },
      ],
    });
  });

  test("a subdomain's records come relative to the root domain", async () => {
    const names = async (name: string, ...records: string[]) => {
      const { fetch } = replies([
        201,
        domain(
          name,
          records.map((host) => record("SPF", "CNAME", host, "x.resend.com")),
        ),
      ]);
      const added = await resend({ apiKey: "k", fetch }).domains?.add(name);
      return added?.records.map((item) => item.name);
    };
    expect(await names("mail.acme.com", "send.mail", "resend._domainkey.mail")).toEqual([
      "send.mail.acme.com",
      "resend._domainkey.mail.acme.com",
    ]);
    expect(await names("a.b.acme.co.uk", "send.a.b")).toEqual(["send.a.b.acme.co.uk"]);
    // A root domain that starts like the record.
    expect(await names("send.com", "send")).toEqual(["send.send.com"]);
  });

  test("a domain declared before is found in the list, page by page", async () => {
    const page = (id: string, name: string, more: boolean) => ({
      object: "list",
      has_more: more,
      data: [{ id, name }],
    });
    const api = replies(
      [403, { name: "validation_error", message: "The domain has been registered already." }],
      [200, page("d1", "other.com", true)],
      [200, page("d2", "acme.com", false)],
      [200, { ...domain("acme.com", []), id: "d2" }],
    );
    const added = await resend({ apiKey: "k", fetch: api.fetch }).domains?.add("acme.com");
    expect(added?.providerDomainId).toBe("d2");
    expect(api.calls.map((call) => call.url)).toEqual([
      "https://api.resend.com/domains",
      "https://api.resend.com/domains?limit=100",
      "https://api.resend.com/domains?limit=100&after=d1",
      "https://api.resend.com/domains/d2",
    ]);
    // Declared by someone else: the first answer says why.
    const taken = replies(
      [403, { message: "The domain has been registered already." }],
      [200, page("d1", "other.com", false)],
    );
    expect(
      await rejection(
        resend({ apiKey: "k", fetch: taken.fetch }).domains?.add("acme.com") as Promise<unknown>,
      ),
    ).toMatchObject({ message: "The domain has been registered already." });
  });

  test("asks for the check, then reads the status", async () => {
    const verify = async (status: string) => {
      const api = replies([200, { id: "d2" }], [200, domain("acme.com", [], status)]);
      const ok = await resend({ apiKey: "k", fetch: api.fetch }).domains?.verify("acme.com", "d2");
      expect(api.calls.map((call) => `${call.method} ${call.url}`)).toEqual([
        "POST https://api.resend.com/domains/d2/verify",
        "GET https://api.resend.com/domains/d2",
      ]);
      return ok;
    };
    expect(await verify("pending")).toBe(false);
    expect(await verify("verified")).toBe(true);
  });
});
