import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { createSendkora } from "../src/client.ts";
import { memoryStore } from "../src/memory.ts";
import { zeptomail } from "../src/providers/zeptomail.ts";
import { message, rejection, replies } from "./helpers.ts";

describe("ZeptoMail", () => {
  test("builds the exact payload, our id in client_reference", async () => {
    const api = replies([201, { request_id: "req-1" }]);
    const zepto = zeptomail({
      apiKey: "Zoho-enczapikey KEY123",
      host: "api.zeptomail.eu",
      fetch: api.fetch,
    });
    const result = await zepto.send(
      message({
        headers: { "X-Custom": "1", Bcc: "evil@x.y" },
        attachments: [
          { filename: "a.txt", content: new Uint8Array([104, 105]), contentType: "text/plain" },
        ],
      }),
    );
    expect(result.providerMessageId).toBe("req-1");
    expect(api.calls[0]?.url).toBe("https://api.zeptomail.eu/v1.1/email");
    expect(api.calls[0]?.headers.get("authorization")).toBe("Zoho-enczapikey KEY123");
    const body = api.sent();
    expect(body).toMatchObject({
      from: { address: "hello@acme.com", name: "Acme" },
      to: [
        { email_address: { address: "bob@example.com" } },
        { email_address: { address: "alice@example.com", name: "Alice" } },
      ],
      reply_to: [{ address: "reply@acme.com" }],
      attachments: [{ name: "a.txt", mime_type: "text/plain", content: "aGk=" }],
      client_reference: "email_1",
      track_opens: false,
    });
    expect(body.mime_headers).toEqual({ "X-Custom": "1", "X-Sendkora-Email-ID": "email_1" });
  });

  test("sends to api.zeptomail.com by default and takes another name", async () => {
    const api = replies([201, { request_id: "r" }]);
    const zepto = zeptomail({ apiKey: "k", name: "zepto-eu", fetch: api.fetch });
    await zepto.send(message());
    expect(zepto.name).toBe("zepto-eu");
    expect(zepto.kinds).toEqual(["transactional"]);
    expect(api.calls[0]?.url).toBe("https://api.zeptomail.com/v1.1/email");
  });

  test.each([
    "cpaas.zoho.com",
    "cpaas.zoho.eu",
    "cpaas.zoho.in",
    "cpaas.zoho.com.au",
    "cpaas.zoho.jp",
    "cpaas.zoho.sa",
    "cpaas.zoho.com.cn",
    "cpaas.zohocloud.ca",
  ])("sends to Zoho CPaaS, which serves the same API: %s", async (host) => {
    const api = replies([201, { request_id: "req-1" }]);
    const zepto = zeptomail({ apiKey: "k", host, fetch: api.fetch });
    expect((await zepto.send(message())).providerMessageId).toBe("req-1");
    expect(api.calls[0]?.url).toBe(`https://${host}/v1.1/email`);
  });

  test.each([
    "evil.test",
    "cpaas.zoho.com.evil.test",
    "evil-cpaas.zoho.com",
    "mail.zoho.com",
    "cpaas.zoho.com/x",
  ])("refuses a host outside Zoho's without calling it: %s", async (host) => {
    const api = replies([200, {}]);
    const zepto = zeptomail({ apiKey: "k", host, fetch: api.fetch });
    expect(await rejection(zepto.send(message()))).toMatchObject({ temporary: false });
    expect(api.calls).toHaveLength(0);
  });

  test("401 is permanent, 503 temporary, the key never appears in the error", async () => {
    const auth = zeptomail({
      apiKey: "SECRETKEY",
      fetch: replies([401, { error: { code: "TM_4001", message: "bad SECRETKEY" } }]).fetch,
    });
    expect(await rejection(auth.send(message()))).toEqual({
      code: "zeptomail_auth_failed",
      temporary: false,
      message: "TM_4001: bad [redacted]",
    });
    const busy = zeptomail({ apiKey: "k", fetch: replies([503, {}]).fetch });
    expect(await rejection(busy.send(message()))).toMatchObject({
      code: "zeptomail_unavailable",
      temporary: true,
    });
  });

  test("webhook: the key header or a fresh signature", async () => {
    const zepto = zeptomail({ apiKey: "k", webhookSecret: "whsec_test" });
    expect(
      await zepto.verifyWebhook?.(new Headers({ "x-sendkora-webhook-key": "whsec_test" }), "{}"),
    ).toBe(true);
    expect(
      await zepto.verifyWebhook?.(new Headers({ "x-sendkora-webhook-key": "nope" }), "{}"),
    ).toBe(false);
    const body = '{"a":1}';
    const signature = createHmac("sha256", "whsec_test").update(body).digest("base64");
    const signed = (ts: number) => new Headers({ "producer-signature": `ts=${ts};s=${signature}` });
    expect(await zepto.verifyWebhook?.(signed(Date.now()), body)).toBe(true);
    expect(await zepto.verifyWebhook?.(signed(Date.now() - 3_600_000), body)).toBe(false);
    expect(await zeptomail({ apiKey: "k" }).verifyWebhook?.(signed(Date.now()), body)).toBe(false);
  });

  test("webhook: the signature as ZeptoMail sends it, URL-encoded", async () => {
    const zepto = zeptomail({ apiKey: "k", webhookSecret: "signing-key" });
    const verify = (s: string, body: string) =>
      zepto.verifyWebhook?.(
        new Headers({ "producer-signature": `ts=${Date.now()};s=${s};s-algorithm=HmacSHA256` }),
        body,
      );
    // A body whose signature holds "+", "/" and "=", the three characters that get encoded.
    const body = '{"event_name":["hardbounce"],"n":8}';
    const hmac = () => createHmac("sha256", "signing-key").update(body);
    const signature = "SRaLWo+R/iQimmfFbqQf6ZWfo66ocrqsn7qK/iFu40Q=";
    expect(hmac().digest("base64")).toBe(signature);
    expect(encodeURIComponent(signature)).toContain("%2BR%2F");

    expect(await verify(encodeURIComponent(signature), body)).toBe(true);
    expect(await verify(signature.replace("+", "%2b").replace("=", "%3d"), body)).toBe(true);
    expect(await verify(signature, body)).toBe(true);
    expect(await verify(hmac().digest("hex"), body)).toBe(true);
    expect(await verify(encodeURIComponent(signature), `${body} `)).toBe(false);
    // Not even URL encoding: refused, never thrown.
    expect(await verify("%E0%A4%A", body)).toBe(false);
  });

  test("webhook: reads bounces and complaints", async () => {
    const events = await zeptomail({ apiKey: "k" }).parseWebhook?.(
      JSON.stringify({
        event_name: ["hardbounce"],
        webhook_request_id: "w1",
        event_message: [
          {
            request_id: "req-1",
            email_info: {
              client_reference: "email_1",
              to: [{ email_address: { address: "Bob@Example.com" } }],
            },
            event_data: [
              {
                details: [
                  {
                    bounced_recipient: "Bob@Example.com",
                    reason: "Mailbox full",
                    time: "2026-11-18T10:00:00Z",
                  },
                ],
              },
            ],
          },
        ],
      }),
    );
    expect(events).toEqual([
      {
        type: "bounced",
        recipient: "bob@example.com",
        emailId: "email_1",
        providerMessageId: "req-1",
        occurredAt: new Date("2026-11-18T10:00:00Z"),
        reason: "Mailbox full",
        dedupeKey: "zeptomail:w1:req-1:bounced:bob@example.com",
      },
    ]);
  });
});

describe("ZeptoMail webhooks, from the request to the store", () => {
  const KEY = "signing-key";
  const event = (name: string, extra: object = {}) =>
    JSON.stringify({
      event_name: [name],
      webhook_request_id: `w-${name}`,
      event_message: [
        {
          request_id: "req-1",
          email_info: { to: [{ email_address: { address: "bob@example.com" } }] },
          event_data: [{ details: [{}] }],
          ...extra,
        },
      ],
    });

  function setup() {
    const store = memoryStore();
    const warnings: string[] = [];
    const mail = createSendkora({
      mode: "production",
      providers: [zeptomail({ apiKey: "k", webhookSecret: KEY })],
      routes: { transactional: { providers: ["zeptomail"] } },
      store,
      logger: { warn: (text) => warnings.push(text) },
    });
    const post = (body: string, headers: Record<string, string> = {}) =>
      mail.webhooks.handle(
        new Request("https://app.example.com/api/webhooks/zeptomail", {
          method: "POST",
          headers,
          body,
        }),
      );
    const signed = (body: string, key = KEY) => {
      const s = encodeURIComponent(createHmac("sha256", key).update(body).digest("base64"));
      return { "producer-signature": `ts=${Date.now()};s=${s};s-algorithm=HmacSHA256` };
    };
    return { store, warnings, post, signed };
  }

  test("a signed bounce or complaint suppresses the address", async () => {
    // "fbl_complaint" is the only name ZeptoMail's documentation gives for a complaint.
    for (const name of ["hardbounce", "feedbackloop", "fbl_complaint"]) {
      const { store, post, signed } = setup();
      const body = event(name);
      const response = await post(body, signed(body));
      expect([name, response.status, await response.json()]).toEqual([name, 200, { received: 1 }]);
      expect(await store.suppressed(["bob@example.com"])).toEqual(["bob@example.com"]);
    }
  });

  test("Verify: an unsigned call gets the 200 it needs, and nothing in it is read", async () => {
    const { store, warnings, post } = setup();
    for (const body of ["", "{}", "not json", event("hardbounce")]) {
      const response = await post(body);
      expect([body, response.status, await response.json()]).toEqual([body, 200, { received: 0 }]);
    }
    expect(await store.suppressed(["bob@example.com"])).toEqual([]);
    expect(warnings[0]).toContain("unsigned");
  });

  test("a wrong key or signature is still refused", async () => {
    const { store, post, signed } = setup();
    const body = event("hardbounce");
    expect((await post(body, signed(body, "another-key"))).status).toBe(401);
    expect((await post(body, { "producer-signature": "" })).status).toBe(401);
    expect((await post(body, { "x-sendkora-webhook-key": "nope" })).status).toBe(401);
    expect(await store.suppressed(["bob@example.com"])).toEqual([]);
  });

  test("a delivery is read under both names it may have, an SMS never", async () => {
    const parse = async (name: string) =>
      (await zeptomail({ apiKey: "k" }).parseWebhook?.(event(name)))?.map((each) => each.type);
    expect(await parse("email_delivered")).toEqual(["delivered"]);
    expect(await parse("delivered")).toEqual(["delivered"]);
    expect(await parse("sms_delivered")).toEqual([]);
    expect(await parse("email_open")).toEqual([]);
  });
});
