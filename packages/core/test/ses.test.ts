import { describe, expect, test } from "bun:test";
import { ses } from "../src/providers/ses.ts";
import { message, rejection, replies } from "./helpers.ts";
import { REGION, signedSns, snsFetch, TOPIC } from "./sns-fixture.ts";

const keys = { region: REGION, accessKeyId: "AKIATEST", secretAccessKey: "SECRET/KEY" };

describe("Amazon SES: sending", () => {
  test("signs a SESv2 SendEmail call with the simple content", async () => {
    const api = replies([200, { MessageId: "ses-1" }]);
    const provider = ses({ ...keys, configurationSet: "sendkora", fetch: api.fetch });
    const result = await provider.send(
      message({
        headers: { "X-Custom": "1" },
        attachments: [
          { filename: "a.txt", content: new Uint8Array([104, 105]), contentType: "text/plain" },
          { filename: "logo.png", content: new Uint8Array([1]), contentId: "<logo>" },
        ],
        tags: [{ name: "flow", value: "signup" }],
        tenant: "acme",
      }),
    );
    expect(result.providerMessageId).toBe("ses-1");
    expect(api.calls[0]?.url).toBe(
      `https://email.${REGION}.amazonaws.com/v2/email/outbound-emails`,
    );
    expect(api.calls[0]?.headers.get("authorization")).toStartWith(
      "AWS4-HMAC-SHA256 Credential=AKIATEST/",
    );
    const body = api.sent();
    expect(body).toMatchObject({
      FromEmailAddress: "Acme <hello@acme.com>",
      Destination: {
        ToAddresses: ["bob@example.com", "Alice <alice@example.com>"],
        CcAddresses: ["cc@example.com"],
      },
      ReplyToAddresses: ["reply@acme.com"],
      ConfigurationSetName: "sendkora",
      Content: {
        Simple: {
          Subject: { Data: "Hi", Charset: "UTF-8" },
          Body: {
            Html: { Data: "<p>Hi</p>", Charset: "UTF-8" },
            Text: { Data: "Hi", Charset: "UTF-8" },
          },
          Headers: [{ Name: "X-Custom", Value: "1" }],
          Attachments: [
            {
              FileName: "a.txt",
              RawContent: "aGk=",
              ContentType: "text/plain",
              ContentDisposition: "ATTACHMENT",
            },
            {
              FileName: "logo.png",
              RawContent: "AQ==",
              ContentDisposition: "INLINE",
              ContentId: "logo",
            },
          ],
        },
      },
      EmailTags: [
        { Name: "sendkora_id", Value: "email_1" },
        { Name: "flow", Value: "signup" },
      ],
    });
    expect(body.TenantName).toBeUndefined();
  });

  test("passes the tenant only when the app uses SES tenants", async () => {
    const api = replies([200, { MessageId: "ses-1" }]);
    await ses({ ...keys, useTenants: true, fetch: api.fetch }).send(message({ tenant: "acme" }));
    expect(api.sent().TenantName).toBe("acme");
  });

  test("encodes a display name that is not ASCII", async () => {
    const api = replies([200, { MessageId: "ses-1" }]);
    await ses({ ...keys, fetch: api.fetch }).send(
      message({ from: "Équipe Kauriks <hello@kauriks.com>" }),
    );
    expect(api.sent().FromEmailAddress).toBe(
      `=?UTF-8?B?${btoa(String.fromCharCode(...new TextEncoder().encode("Équipe Kauriks")))}?= <hello@kauriks.com>`,
    );
  });

  test("429 is temporary, a rejection permanent, the secret key never in the error", async () => {
    const busy = ses({
      ...keys,
      fetch: replies([429, { message: "Maximum sending rate exceeded." }]).fetch,
    });
    expect(await rejection(busy.send(message()))).toMatchObject({
      code: "ses_unavailable",
      temporary: true,
    });
    const rejected = ses({
      ...keys,
      fetch: replies([400, { message: "Email address is not verified. SECRET/KEY" }]).fetch,
    });
    const error = await rejection(rejected.send(message()));
    expect(error).toMatchObject({ code: "ses_rejected", temporary: false });
    expect(error.message).not.toContain("SECRET/KEY");
  });
});

describe("Amazon SES: events by SNS", () => {
  const provider = (fetch?: typeof globalThis.fetch) =>
    ses({ ...keys, topicArn: TOPIC, ...(fetch ? { fetch } : {}) });
  const notify = (event: unknown) =>
    JSON.stringify(signedSns({ Type: "Notification", Message: JSON.stringify(event) }));

  test("verifies the signature and the topic", async () => {
    const { fetch } = snsFetch();
    const body = notify({ eventType: "Delivery", mail: { messageId: "m1" } });
    expect(await provider(fetch).verifyWebhook?.(new Headers(), body)).toBe(true);
    expect(await ses({ ...keys, fetch }).verifyWebhook?.(new Headers(), body)).toBe(false);
    expect(await provider(fetch).verifyWebhook?.(new Headers(), "not json")).toBe(false);
  });

  test("reads deliveries, bounces and complaints per recipient", async () => {
    const mail = {
      messageId: "m1",
      timestamp: "2026-12-18T09:00:00.000Z",
      destination: ["a@x.io", "b@x.io"],
      tags: { sendkora_id: ["email_1"] },
    };
    const delivered = await provider().parseWebhook?.(
      notify({
        eventType: "Delivery",
        mail,
        delivery: { timestamp: "2026-12-18T09:00:05.000Z", recipients: ["A@x.io"] },
      }),
    );
    expect(delivered).toMatchObject([
      {
        type: "delivered",
        recipient: "a@x.io",
        emailId: "email_1",
        providerMessageId: "m1",
        occurredAt: new Date("2026-12-18T09:00:05.000Z"),
      },
    ]);
    const bounced = await provider().parseWebhook?.(
      notify({
        eventType: "Bounce",
        mail,
        bounce: {
          bounceType: "Permanent",
          bouncedRecipients: [{ emailAddress: "b@x.io", diagnosticCode: "550 5.1.1 user unknown" }],
        },
      }),
    );
    expect(bounced?.map((each) => [each.type, each.recipient, each.reason])).toEqual([
      ["bounced", "b@x.io", "550 5.1.1 user unknown"],
    ]);
    const soft = await provider().parseWebhook?.(
      notify({
        eventType: "Bounce",
        mail,
        bounce: { bounceType: "Transient", bouncedRecipients: [{ emailAddress: "b@x.io" }] },
      }),
    );
    expect(soft?.[0]?.type).toBe("soft_bounced");
    const complaint = await provider().parseWebhook?.(
      notify({
        notificationType: "Complaint",
        mail,
        complaint: { complainedRecipients: [{ emailAddress: "a@x.io" }] },
      }),
    );
    expect(complaint?.map((each) => [each.type, each.recipient])).toEqual([
      ["complained", "a@x.io"],
    ]);
    const opened = await provider().parseWebhook?.(notify({ eventType: "Open", mail }));
    expect(opened?.map((each) => each.type)).toEqual(["opened", "opened"]);
    expect(new Set(opened?.map((each) => each.dedupeKey)).size).toBe(2);
  });

  test("confirms the topic subscription on its SNS address only", async () => {
    const { fetch, urls } = snsFetch();
    const confirm = JSON.stringify(
      signedSns({
        Type: "SubscriptionConfirmation",
        Message: "You have chosen to subscribe",
        Token: "t",
        SubscribeURL: `https://sns.${REGION}.amazonaws.com/?Action=ConfirmSubscription&Token=t`,
      }),
    );
    expect(await provider(fetch).parseWebhook?.(confirm)).toEqual([]);
    expect(urls).toContain(
      `https://sns.${REGION}.amazonaws.com/?Action=ConfirmSubscription&Token=t`,
    );
    const evil = JSON.stringify(
      signedSns({
        Type: "SubscriptionConfirmation",
        Message: "m",
        Token: "t",
        SubscribeURL: "https://evil.com/?x",
      }),
    );
    await expect(provider(fetch).parseWebhook?.(evil) as Promise<unknown>).rejects.toThrow();
    expect(urls.some((url) => url.includes("evil.com"))).toBe(false);
  });
});

describe("Amazon SES: domains", () => {
  test("declares the domain with Easy DKIM and reads it back when it exists", async () => {
    const tokens = ["t1", "t2", "t3"];
    const created = replies([
      200,
      {
        IdentityType: "DOMAIN",
        VerifiedForSendingStatus: false,
        DkimAttributes: { Tokens: tokens },
      },
    ]);
    const domain = await ses({ ...keys, fetch: created.fetch }).domains?.add("acme.com");
    expect(created.calls[0]?.url).toBe(`https://email.${REGION}.amazonaws.com/v2/email/identities`);
    expect(domain).toEqual({
      providerDomainId: "acme.com",
      records: tokens.map((token) => ({
        purpose: "dkim",
        type: "CNAME",
        name: `${token}._domainkey.acme.com`,
        value: `${token}.dkim.amazonses.com`,
      })),
    });
    const again = replies(
      [400, { message: "Email identity acme.com already exist." }],
      [200, { VerifiedForSendingStatus: true, DkimAttributes: { Tokens: tokens } }],
    );
    const provider = ses({ ...keys, fetch: again.fetch });
    expect((await provider.domains?.add("acme.com"))?.records).toHaveLength(3);
    expect(again.calls[1]?.url).toBe(
      `https://email.${REGION}.amazonaws.com/v2/email/identities/acme.com`,
    );
    expect(await provider.domains?.verify("acme.com", "acme.com")).toBe(true);
  });
});
