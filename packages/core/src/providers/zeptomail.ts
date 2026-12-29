/*
 * ZeptoMail (Zoho): transactional only, by its HTTP API. Ported from the Sendkora app's engine
 * with its tests. ZeptoMail's API gives no DNS values: its domains are set up in its console.
 */
import type { NormalizedEvent, OutboundMessage, Provider } from "../types.ts";
import { ProviderError } from "../types.ts";
import {
  asString,
  bareAddress,
  bareContentId,
  hmacBytes,
  httpError,
  networkError,
  parseMailbox,
  redactSecrets,
  safeEqual,
  sanitizeHeaders,
  sha256Hex,
  toBase64,
} from "../util.ts";

/**
 * The hosts of ZeptoMail by region, and those of Zoho CPaaS, which serves the same API; anything
 * else is refused (no request to another host).
 */
export const ZEPTOMAIL_HOST =
  /^(api\.zeptomail\.(com|eu|in|com\.au|jp|ca|sa|com\.cn)|cpaas\.(zoho\.(com|eu|in|com\.au|jp|sa|com\.cn)|zohocloud\.ca))$/;

const KEY_HEADER = "x-sendkora-webhook-key";
const SIGNATURE_HEADER = "producer-signature";
const MAX_SKEW_MS = 10 * 60 * 1000;

export type ZeptomailOptions = {
  /** The Send Mail token, with or without its `Zoho-enczapikey ` prefix. */
  apiKey: string;
  /** The one on your API page: api.zeptomail.com by default, api.zeptomail.eu, cpaas.zoho.com… */
  host?: string;
  /** Sent back by ZeptoMail in `x-sendkora-webhook-key`, or used to check its signature. */
  webhookSecret?: string;
  name?: string;
  fetch?: typeof fetch;
};

type Event = Omit<NormalizedEvent, "provider">;

const recipient = (value: string) => ({ email_address: parseMailbox(value) });

function errorMessage(body: unknown, status: number): string {
  const root = (body ?? {}) as {
    message?: unknown;
    data?: { message?: unknown; code?: unknown };
    error?: {
      code?: unknown;
      message?: unknown;
      details?: { code?: unknown; message?: unknown }[];
    };
  };
  const code = asString(root.error?.code) ?? asString(root.data?.code);
  const message =
    asString(root.error?.message) ??
    asString(root.data?.message) ??
    asString(root.message) ??
    `ZeptoMail error (HTTP ${status})`;
  const details = (root.error?.details ?? [])
    .map((detail) => [asString(detail?.code), asString(detail?.message)].filter(Boolean).join(": "))
    .filter(Boolean);
  const head = code ? `${code}: ${message}` : message;
  return details.length ? `${head} (${details.join("; ")})` : head;
}

export function zeptomailPayload(message: OutboundMessage) {
  const inline = message.attachments.filter((file) => bareContentId(file.contentId ?? ""));
  const regular = message.attachments.filter((file) => !bareContentId(file.contentId ?? ""));
  return {
    from: parseMailbox(message.from),
    to: message.to.map(recipient),
    ...(message.cc.length ? { cc: message.cc.map(recipient) } : {}),
    ...(message.bcc.length ? { bcc: message.bcc.map(recipient) } : {}),
    ...(message.replyTo.length ? { reply_to: message.replyTo.map(parseMailbox) } : {}),
    subject: message.subject,
    ...(message.html !== undefined ? { htmlbody: message.html } : {}),
    ...(message.text !== undefined ? { textbody: message.text } : {}),
    mime_headers: { ...sanitizeHeaders(message.headers), "X-Sendkora-Email-ID": message.id },
    ...(regular.length
      ? {
          attachments: regular.map((file) => ({
            name: file.filename,
            mime_type: file.contentType || "application/octet-stream",
            content: toBase64(file.content),
          })),
        }
      : {}),
    ...(inline.length
      ? {
          inline_images: inline.map((file) => ({
            cid: bareContentId(file.contentId ?? ""),
            mime_type: file.contentType || "application/octet-stream",
            content: toBase64(file.content),
          })),
        }
      : {}),
    track_opens: false,
    track_clicks: false,
    client_reference: message.id,
  };
}

/**
 * `producer-signature: ts=<time>;s=<HMAC-SHA256 of the raw body>;s-algorithm=HmacSHA256`. The
 * signature arrives in URL-encoded Base64; plain Base64 and hex are accepted too.
 */
async function verifySignature(secret: string, header: string, body: string): Promise<boolean> {
  const parts: Record<string, string> = {};
  for (const part of header.split(/[;,]/)) {
    const index = part.indexOf("=");
    if (index > 0) parts[part.slice(0, index).trim().toLowerCase()] = part.slice(index + 1).trim();
  }
  // Base64 only has these three characters to encode: any other escape is not a signature.
  const signature = parts.s?.replace(/%(2B|2F|3D)/gi, decodeURIComponent);
  const ts = Number(parts.ts);
  if (!signature || !Number.isFinite(ts)) return false;
  const tsMs = ts > 1e12 ? ts : ts * 1000;
  if (Math.abs(Date.now() - tsMs) > MAX_SKEW_MS) return false;
  const hmac = new Uint8Array(await hmacBytes(secret, body));
  const hex = [...hmac].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return safeEqual(signature, toBase64(hmac)) || safeEqual(signature.toLowerCase(), hex);
}

type ZeptoDetail = {
  reason?: unknown;
  bounced_recipient?: unknown;
  time?: unknown;
  diagnostic_message?: unknown;
};
type ZeptoMessage = {
  email_info?: { client_reference?: unknown; to?: { email_address?: { address?: unknown } }[] };
  event_data?: { details?: ZeptoDetail[] }[];
  request_id?: unknown;
};

function kindOf(
  name: unknown,
): "bounced" | "soft_bounced" | "complained" | "delivered" | undefined {
  const normalized = typeof name === "string" ? name.toLowerCase().replace(/[\s_-]+/g, "") : "";
  if (normalized === "hardbounce") return "bounced";
  if (normalized === "softbounce") return "soft_bounced";
  // ZeptoMail documents neither name: "fbl_complaint" is what it calls the object of a complaint,
  // and "email_delivered" follows "email_open" and "sms_delivered".
  if (normalized === "feedbackloop" || normalized === "fblcomplaint") return "complained";
  if (normalized === "emaildelivered" || normalized === "delivered") return "delivered";
  return undefined;
}

function parseTime(value: unknown): Date | undefined {
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  const time = new Date(value);
  return Number.isNaN(time.getTime()) ? undefined : time;
}

/** Bounces, complaints and deliveries; opens and clicks are never tracked. */
export async function parseZeptomailWebhook(body: string): Promise<Event[]> {
  const payload = JSON.parse(body) as {
    event_name?: unknown;
    event_message?: ZeptoMessage[];
    webhook_request_id?: unknown;
  };
  if (!payload || typeof payload !== "object") return [];
  const names = Array.isArray(payload.event_name) ? payload.event_name : [payload.event_name];
  const types = [...new Set(names.map(kindOf).filter((type) => type !== undefined))];
  if (!types.length || !Array.isArray(payload.event_message)) return [];
  const webhookId = asString(payload.webhook_request_id) ?? (await sha256Hex(body));

  const events: Event[] = [];
  for (const item of payload.event_message) {
    if (!item || typeof item !== "object") continue;
    const details = (item.event_data ?? []).flatMap((entry) => entry?.details ?? []);
    const fromDetails = details
      .map((detail) => asString(detail?.bounced_recipient))
      .filter(Boolean);
    const fromTo = (item.email_info?.to ?? [])
      .map((entry) => asString(entry?.email_address?.address))
      .filter(Boolean);
    const recipients = [...new Set((fromDetails.length ? fromDetails : fromTo) as string[])];
    const requestId = asString(item.request_id);
    const emailId = asString(item.email_info?.client_reference);
    for (const type of types) {
      for (const address of recipients) {
        const detail =
          details.find(
            (entry) => asString(entry?.bounced_recipient)?.toLowerCase() === address.toLowerCase(),
          ) ?? details[0];
        const reason = asString(detail?.diagnostic_message) ?? asString(detail?.reason);
        events.push({
          type,
          recipient: bareAddress(address),
          ...(emailId ? { emailId } : {}),
          ...(requestId ? { providerMessageId: requestId } : {}),
          occurredAt: parseTime(detail?.time) ?? new Date(),
          ...(reason ? { reason } : {}),
          dedupeKey: `zeptomail:${webhookId}:${requestId ?? emailId ?? "-"}:${type}:${address.toLowerCase()}`,
        });
      }
    }
  }
  return events;
}

export function zeptomail(options: ZeptomailOptions): Provider {
  const apiKey = options.apiKey.trim().replace(/^Zoho-enczapikey\s+/i, "");
  const host = (options.host ?? "api.zeptomail.com").trim().toLowerCase();
  const secrets = [apiKey, options.webhookSecret ?? ""];
  const request = options.fetch ?? fetch;

  return {
    name: options.name ?? "zeptomail",
    kinds: ["transactional"],
    capabilities: {
      attachments: true,
      inlineImages: true,
      customHeaders: true,
      multipleReplyTo: true,
      maxRecipients: 50,
    },
    secrets,

    async send(message) {
      if (!apiKey || !ZEPTOMAIL_HOST.test(host))
        throw new ProviderError(
          "zeptomail_auth_failed",
          "The ZeptoMail key or host is invalid.",
          false,
        );
      let response: Response;
      try {
        response = await request(`https://${host}/v1.1/email`, {
          method: "POST",
          headers: {
            Authorization: `Zoho-enczapikey ${apiKey}`,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify(zeptomailPayload(message)),
          signal: AbortSignal.timeout(15_000),
          redirect: "error",
        });
      } catch (error) {
        throw networkError("zeptomail", error, secrets);
      }
      const body: unknown = await response.json().catch(() => undefined);
      if (response.status === 200 || response.status === 201)
        return {
          providerMessageId: asString((body as { request_id?: unknown })?.request_id) ?? message.id,
        };
      throw httpError(
        "zeptomail",
        response.status,
        redactSecrets(errorMessage(body, response.status), secrets),
      );
    },

    async verifyWebhook(headers, body) {
      const secret = options.webhookSecret;
      if (!secret) return false;
      // The key header (set by hand in ZeptoMail) or the signature ZeptoMail computes itself.
      const key = headers.get(KEY_HEADER);
      if (key && safeEqual(key, secret)) return true;
      const signature = headers.get(SIGNATURE_HEADER);
      return signature ? verifySignature(secret, signature, body) : false;
    },

    // "Verify", in ZeptoMail's console, posts without key or signature and refuses an address that
    // does not answer 200: the Authentication Key can only be set once the webhook exists.
    isWebhookProbe: (headers) => !headers.has(KEY_HEADER) && !headers.has(SIGNATURE_HEADER),

    parseWebhook: parseZeptomailWebhook,
  };
}
