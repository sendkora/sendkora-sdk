import { describe, expect, test } from "bun:test";
import { smtp } from "../src/providers/smtp.ts";
import { message, rejection } from "./helpers.ts";

type Mail = Record<string, unknown> & { attachments?: Record<string, unknown>[] };

function transport(fail?: object) {
  const mails: Mail[] = [];
  return {
    mails,
    async sendMail(mail: object) {
      if (fail) throw fail;
      mails.push(mail as Mail);
      return { messageId: "<abc@smtp.test>" };
    },
  };
}

describe("SMTP", () => {
  test("hands nodemailer the whole message", async () => {
    const fake = transport();
    const result = await smtp({ url: "smtps://user:pa%24s@smtp.test" }, { transport: fake }).send(
      message({
        headers: { "X-Custom": "1" },
        attachments: [
          { filename: "a.txt", content: new Uint8Array([104, 105]), contentType: "text/plain" },
          { filename: "logo.png", content: new Uint8Array([1]), contentId: "<logo>" },
        ],
      }),
    );
    expect(result.providerMessageId).toBe("abc@smtp.test");
    const mail = fake.mails[0];
    expect(mail).toMatchObject({
      from: "Acme <hello@acme.com>",
      to: ["bob@example.com", "Alice <alice@example.com>"],
      cc: ["cc@example.com"],
      replyTo: ["reply@acme.com"],
      subject: "Hi",
      html: "<p>Hi</p>",
      text: "Hi",
      headers: { "X-Custom": "1", "X-Sendkora-Email-ID": "email_1" },
    });
    expect(mail?.attachments?.map((file) => [file.filename, file.contentType, file.cid])).toEqual([
      ["a.txt", "text/plain", undefined],
      ["logo.png", undefined, "logo"],
    ]);
    expect(String(mail?.attachments?.[0]?.content)).toBe("hi");
  });

  test("a 4xx reply or a lost connection is temporary, a 5xx reply permanent", async () => {
    const send = (fail: object) =>
      rejection(
        smtp({ host: "smtp.test", port: 587 }, { transport: transport(fail) }).send(message()),
      );
    expect(await send({ responseCode: 421, response: "421 try later" })).toMatchObject({
      code: "smtp_unavailable",
      temporary: true,
    });
    expect(await send({ code: "ECONNECTION", message: "connect ECONNREFUSED" })).toMatchObject({
      temporary: true,
    });
    expect(await send({ responseCode: 550, response: "550 no such user" })).toMatchObject({
      code: "smtp_rejected",
      temporary: false,
    });
    expect(
      await send({ code: "EAUTH", responseCode: 535, response: "535 bad login" }),
    ).toMatchObject({
      code: "smtp_auth_failed",
      temporary: false,
    });
  });

  test("never shows the password, plain or URL-encoded", async () => {
    const leak = { responseCode: 535, response: "535 bad login pa$s pa%24s" };
    const fromUrl = await rejection(
      smtp({ url: "smtp://user:pa%24s@smtp.test:587" }, { transport: transport(leak) }).send(
        message(),
      ),
    );
    expect(fromUrl.message).not.toContain("pa$s");
    expect(fromUrl.message).not.toContain("pa%24s");
    const fromAuth = smtp(
      { host: "smtp.test", port: 587, auth: { user: "user", pass: "pa$s" } },
      { transport: transport(leak) },
    );
    expect(fromAuth.secrets).toContain("pa$s");
    expect((await rejection(fromAuth.send(message()))).message).not.toContain("pa$s");
  });

  test("sends both kinds, and has no webhook", () => {
    const provider = smtp({ url: "smtp://smtp.test" });
    expect(provider.name).toBe("smtp");
    expect(provider.kinds).toEqual(["transactional", "marketing"]);
    expect(provider.verifyWebhook).toBeUndefined();
  });
});

// Real nodemailer against a real SMTP server: set SENDKORA_TEST_SMTP=smtp://localhost:1025 (Mailpit).
const live = process.env.SENDKORA_TEST_SMTP;
const mailpit = process.env.SENDKORA_TEST_MAILPIT;
describe.skipIf(!live || !mailpit)("SMTP with nodemailer and Mailpit", () => {
  test("delivers through the SMTP server", async () => {
    const subject = `smtp ${crypto.randomUUID()}`;
    const result = await smtp({ url: live ?? "" }, { requireTLS: false }).send(
      message({ subject, bcc: [] }),
    );
    expect(result.providerMessageId).toBeTruthy();
    const found = (await (
      await fetch(`${mailpit}/api/v1/search?query=${encodeURIComponent(`subject:"${subject}"`)}`)
    ).json()) as {
      messages: { Subject: string }[];
    };
    expect(found.messages.map((each) => each.Subject)).toEqual([subject]);
  });
});
