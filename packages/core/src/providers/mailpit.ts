/*
 * Development mode: every email goes to Mailpit's HTTP send API (Mailpit 1.18 or later), so the
 * core stays fetch-only. Fields checked against Mailpit v1.27's swagger.json (2026-12-18).
 */
import type { OutboundMessage, SendResult } from "../types.ts";
import { parseMailbox, toBase64 } from "../util.ts";

export const MAILPIT_URL = "http://localhost:8025";

const contact = (value: string) => {
  const { address, name } = parseMailbox(value);
  return name ? { Email: address, Name: name } : { Email: address };
};

export class MailpitUnavailable extends Error {}

export function mailpitTransport(url: string = MAILPIT_URL, fetchImpl: typeof fetch = fetch) {
  const base = url.replace(/\/+$/, "");
  const unreachable = () =>
    new MailpitUnavailable(
      `Mailpit is not reachable at ${base}: start it (docker run -p 8025:8025 -p 1025:1025 axllent/mailpit) or set mailpit.url.`,
    );

  return async function send(message: OutboundMessage, route: string[]): Promise<SendResult> {
    let response: Response;
    try {
      response = await fetchImpl(`${base}/api/v1/send`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          From: contact(message.from),
          To: message.to.map(contact),
          Cc: message.cc.map(contact),
          Bcc: message.bcc.map((value) => parseMailbox(value).address),
          ReplyTo: message.replyTo.map(contact),
          Subject: message.subject,
          ...(message.html ? { HTML: message.html } : {}),
          ...(message.text ? { Text: message.text } : {}),
          // The route it would have taken in production, to check routing without sending.
          Headers: { ...message.headers, "X-Sendkora-Route": route.join(", ") || "none" },
          // Mailpit keeps only letters, digits, dots, dashes and underscores in a tag.
          Tags: [message.kind, ...message.tags.map((tag) => `${tag.name}.${tag.value}`)],
          Attachments: message.attachments.map((file) => ({
            Filename: file.filename,
            Content: toBase64(file.content),
            ...(file.contentType ? { ContentType: file.contentType } : {}),
            ...(file.contentId ? { ContentID: file.contentId } : {}),
          })),
        }),
      });
    } catch {
      throw unreachable();
    }
    if (!response.ok) throw unreachable();
    const { ID } = (await response.json()) as { ID?: string };
    return { providerMessageId: ID ?? message.id };
  };
}
