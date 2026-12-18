/*
 * Any SMTP server, through nodemailer (an optional peer, loaded on first send). The one provider
 * that needs Node: it opens TCP sockets. SMTP has no webhook: bounces come back by email, and
 * the app learns of them only through what its server reports.
 */
import { Buffer } from "node:buffer";
import type { OutboundMessage, Provider } from "../types.ts";
import { ProviderError } from "../types.ts";
import { asString, bareContentId, redactSecrets, sanitizeHeaders } from "../util.ts";

export type SmtpConnection =
  /** smtp://user:pass@host:587 (STARTTLS) or smtps://user:pass@host:465 (TLS). */
  | { url: string }
  | { host: string; port: number; secure?: boolean; auth?: { user: string; pass: string } };

/** What Sendkora needs from a nodemailer transport. */
export type SmtpTransport = { sendMail(mail: object): Promise<{ messageId?: string }> };

export type SmtpOptions = {
  name?: string;
  /** Refuse a server that offers no STARTTLS on a plain port. True by default; false for a local relay. */
  requireTLS?: boolean;
  /** A ready transport (nodemailer's, or a fake in tests) instead of one built from the connection. */
  transport?: SmtpTransport;
};

function settings(connection: SmtpConnection) {
  if (!("url" in connection)) {
    const { auth, ...rest } = connection;
    return {
      ...rest,
      secure: connection.secure ?? connection.port === 465,
      auth,
      secrets: [auth?.pass ?? ""],
    };
  }
  let url: URL;
  try {
    url = new URL(connection.url);
  } catch {
    // The parser's message repeats the URL, password included.
    throw new Error(
      "The SMTP URL is not valid: use smtp://user:pass@host:587 or smtps://user:pass@host:465.",
    );
  }
  if (url.protocol !== "smtp:" && url.protocol !== "smtps:")
    throw new Error("The SMTP URL must start with smtp:// or smtps://.");
  const secure = url.protocol === "smtps:";
  const pass = decodeURIComponent(url.password);
  return {
    host: url.hostname,
    port: url.port ? Number(url.port) : secure ? 465 : 587,
    secure,
    auth: url.username ? { user: decodeURIComponent(url.username), pass } : undefined,
    secrets: [pass, url.password],
  };
}

export function smtpMail(message: OutboundMessage) {
  return {
    from: message.from,
    to: message.to,
    cc: message.cc,
    bcc: message.bcc,
    replyTo: message.replyTo,
    subject: message.subject,
    ...(message.html !== undefined ? { html: message.html } : {}),
    ...(message.text !== undefined ? { text: message.text } : {}),
    headers: { ...sanitizeHeaders(message.headers), "X-Sendkora-Email-ID": message.id },
    attachments: message.attachments.map((file) => {
      const cid = bareContentId(file.contentId ?? "");
      return {
        filename: file.filename,
        content: Buffer.from(file.content),
        ...(file.contentType ? { contentType: file.contentType } : {}),
        ...(cid ? { cid } : {}),
      };
    }),
  };
}

function smtpError(error: unknown, secrets: readonly string[]): ProviderError {
  const failure = (error ?? {}) as {
    code?: unknown;
    responseCode?: unknown;
    response?: unknown;
    message?: unknown;
  };
  const message = redactSecrets(
    asString(failure.response) ?? asString(failure.message) ?? "SMTP error",
    secrets,
  );
  const reply = typeof failure.responseCode === "number" ? failure.responseCode : 0;
  if (failure.code === "EAUTH" || reply === 535)
    return new ProviderError("smtp_auth_failed", message, false);
  if (reply >= 500) return new ProviderError("smtp_rejected", message, false);
  // A 4xx reply, a lost connection or a timeout: the server may accept it later.
  return new ProviderError("smtp_unavailable", message, true);
}

export function smtp(connection: SmtpConnection, options: SmtpOptions = {}): Provider {
  const { secrets, ...server } = settings(connection);
  let ready: Promise<SmtpTransport> | undefined;

  // One transport per provider, built on the first send: nodemailer loads only when used.
  const transport = () => {
    if (options.transport) return Promise.resolve(options.transport);
    ready ??= import("nodemailer").then(
      (nodemailer) =>
        nodemailer.createTransport({
          ...server,
          requireTLS: !server.secure && (options.requireTLS ?? true),
          connectionTimeout: 10_000,
          greetingTimeout: 10_000,
          socketTimeout: 30_000,
          tls: { minVersion: "TLSv1.2" },
        }) as SmtpTransport,
      () => {
        ready = undefined;
        throw new ProviderError(
          "smtp_missing_dependency",
          "Install nodemailer to use SMTP.",
          false,
        );
      },
    );
    return ready;
  };

  return {
    name: options.name ?? "smtp",
    kinds: ["transactional", "marketing"],
    capabilities: {
      attachments: true,
      inlineImages: true,
      customHeaders: true,
      multipleReplyTo: true,
      maxRecipients: 50,
    },
    secrets,

    async send(message) {
      const sender = await transport();
      try {
        const info = await sender.sendMail(smtpMail(message));
        return {
          providerMessageId:
            asString(info.messageId)?.replace(/^<+/, "").replace(/>+$/, "") ?? message.id,
        };
      } catch (error) {
        throw smtpError(error, secrets);
      }
    },
  };
}
