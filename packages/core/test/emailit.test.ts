import { describe, expect, test } from "bun:test";
import { emailit, verifyEmailitSignature } from "../src/providers/emailit.ts";
import { message, rejection, replies } from "./helpers.ts";

describe("Emailit (API v2)", () => {
  test("Bearer key, our id in meta, attachments with their type", async () => {
    const api = replies([200, { id: "em_1", object: "email", status: "accepted" }]);
    const provider = emailit({ apiKey: "secret_k", fetch: api.fetch });
    const result = await provider.send(
      message({ attachments: [{ filename: "a.txt", content: new Uint8Array([104, 105]) }] }),
    );
    expect(result.providerMessageId).toBe("em_1");
    expect(api.calls[0]?.url).toBe("https://api.emailit.com/v2/emails");
    expect(api.calls[0]?.headers.get("authorization")).toBe("Bearer secret_k");
    expect(api.calls[0]?.headers.get("idempotency-key")).toBe("email_1");
    expect(api.sent()).toMatchObject({
      from: "Acme <hello@acme.com>",
      reply_to: ["reply@acme.com"],
      meta: { sendkora_id: "email_1" },
      tracking: false,
      attachments: [
        { filename: "a.txt", content: "aGk=", content_type: "application/octet-stream" },
      ],
    });
  });

  test("402 (no credits) fails over at once; 429 is retried", async () => {
    const broke = emailit({
      apiKey: "k",
      fetch: replies([402, { error: "Insufficient credits" }]).fetch,
    });
    expect(await rejection(broke.send(message()))).toMatchObject({
      code: "emailit_rejected",
      temporary: false,
    });
    const busy = emailit({
      apiKey: "k",
      fetch: replies([429, { error: "Rate limit exceeded" }]).fetch,
    });
    expect(await rejection(busy.send(message()))).toMatchObject({ temporary: true });
  });

  test("the signature matches the documentation's test vector", async () => {
    const secret = "whsec_4f2a9c1e7b3d5a8f0e6c2b9d4a7f1e3c5b8d0a2f6e9c3b7d1a5f8e2c4b6d9a0f";
    const body = '[{"event_id":"evt_2xGk7Nq1VbD5sR8tLmW3eYhC6aP","type":"email.delivered"}]';
    const headers = new Headers({
      "x-emailit-timestamp": "1790846045",
      "x-emailit-signature": "7242b580f77ec488f8ac21b57f092e3db61a431694f13074c7b4c85a4dd04be3",
    });
    expect(await verifyEmailitSignature(secret, headers, body, 1_790_846_045)).toBe(true);
    expect(await verifyEmailitSignature(secret, headers, body, 1_790_846_045 + 301)).toBe(false);
    expect(await verifyEmailitSignature(secret, headers, `${body} `, 1_790_846_045)).toBe(false);
  });

  test("events: our id from meta, bounce and failure told apart", async () => {
    const events = await emailit({ apiKey: "k" }).parseWebhook?.(
      JSON.stringify([
        {
          event_id: "evt_1",
          type: "email.delivered",
          object: { id: "em_1", to: "Ada <Ada@x.com>", meta: { sendkora_id: "email_1" } },
        },
        { event_id: "evt_2", type: "email.bounced", object: { id: "em_2", to: "b@x.com" } },
        { event_id: "evt_3", type: "email.rejected", object: { id: "em_3", to: "c@x.com" } },
        { event_id: "evt_4", type: "email.loaded", object: { id: "em_4", to: "d@x.com" } },
      ]),
    );
    expect(
      events?.map((event) => [event.type, event.recipient, event.emailId, event.dedupeKey]),
    ).toEqual([
      ["delivered", "ada@x.com", "email_1", "emailit:evt_1"],
      ["bounced", "b@x.com", undefined, "emailit:evt_2"],
      ["failed", "c@x.com", undefined, "emailit:evt_3"],
    ]);
  });
});

describe("Emailit domains", () => {
  const domainBody = {
    object: "domain",
    id: "dom_4K468",
    name: "acme.com",
    verification_status: "pending",
    dns_records: [
      {
        required: true,
        type: "MX",
        name: "emailit.acme.com",
        value: "feedback-smtp.ffdc-1.emailit.com",
        priority: 10,
      },
      {
        required: true,
        type: "TXT",
        name: "emailit.acme.com",
        value: "v=spf1 include:_spf.emailit.com ~all",
      },
      {
        required: true,
        type: "TXT",
        name: "emailit._domainkey.acme.com",
        value: "v=DKIM1; t=s; p=MIIB",
      },
      { required: false, type: "TXT", name: "_dmarc.acme.com", value: "v=DMARC1; p=none;" },
    ],
  };

  test("keeps the required records; a domain declared before is read back by its id", async () => {
    const created = replies([201, domainBody]);
    const domain = await emailit({ apiKey: "k", fetch: created.fetch }).domains?.add("acme.com");
    expect(domain?.providerDomainId).toBe("dom_4K468");
    expect(domain?.records.map((record) => [record.purpose, record.type, record.priority])).toEqual(
      [
        ["return_path", "MX", 10],
        ["spf", "TXT", undefined],
        ["dkim", "TXT", undefined],
      ],
    );
    const again = replies(
      [409, { error: "exists", existing: { id: "dom_4K468" } }],
      [200, domainBody],
    );
    await emailit({ apiKey: "k", fetch: again.fetch }).domains?.add("acme.com");
    expect(again.calls[1]?.url).toBe("https://api.emailit.com/v2/domains/dom_4K468");
  });

  test("verified only when its status says so", async () => {
    const verify = (status: string) =>
      emailit({
        apiKey: "k",
        fetch: replies([200, { ...domainBody, verification_status: status }]).fetch,
      }).domains?.verify("acme.com", "dom_4K468");
    expect(await verify("pending")).toBe(false);
    expect(await verify("verified")).toBe(true);
  });
});
