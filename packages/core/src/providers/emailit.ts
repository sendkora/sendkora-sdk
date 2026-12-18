/*
 * Emailit, API v2 (documentation read on 2026-11-18: https://emailit.com/docs/). Each recipient
 * becomes an email of its own at Emailit; Sendkora's id travels in `meta` and comes back in
 * every webhook. Bounce events carry no reason (only `email.attempted` has the SMTP answer).
 * Ported from the Sendkora app's engine with its tests.
 */
import type {
  DnsPurpose,
  DnsRecord,
  NormalizedEvent,
  OutboundMessage,
  Provider,
  ProviderDomain,
} from "../types.ts";
import { ProviderError } from "../types.ts";
import {
  asString,
  bareAddress,
  bareContentId,
  hmacHex,
  httpError,
  networkError,
  redactSecrets,
  safeEqual,
  sanitizeHeaders,
  toBase64,
} from "../util.ts";

const BASE_URL = "https://api.emailit.com/v2";
const SIGNATURE_HEADER = "x-emailit-signature";
const TIMESTAMP_HEADER = "x-emailit-timestamp";
const MAX_SKEW_SECONDS = 300;

export type EmailitOptions = {
  apiKey: string;
  /** The `whsec_…` secret shown when the webhook is created. */
  webhookSecret?: string;
  name?: string;
  fetch?: typeof fetch;
};

type Event = Omit<NormalizedEvent, "provider">;

function errorMessage(body: unknown, status: number): string {
  const root = (body ?? {}) as { error?: unknown; message?: unknown; validation_errors?: unknown };
  const head = asString(root.message) ?? asString(root.error) ?? `Emailit error (HTTP ${status})`;
  const details = Array.isArray(root.validation_errors)
    ? root.validation_errors.map((item) => (typeof item === "string" ? item : JSON.stringify(item)))
    : [];
  return details.length ? `${head} (${details.join("; ")})` : head;
}

export function emailitPayload(message: OutboundMessage) {
  return {
    from: message.from,
    to: message.to,
    ...(message.cc.length ? { cc: message.cc } : {}),
    ...(message.bcc.length ? { bcc: message.bcc } : {}),
    ...(message.replyTo.length ? { reply_to: message.replyTo } : {}),
    subject: message.subject,
    ...(message.html !== undefined ? { html: message.html } : {}),
    ...(message.text !== undefined ? { text: message.text } : {}),
    headers: { ...sanitizeHeaders(message.headers), "X-Sendkora-Email-ID": message.id },
    meta: { sendkora_id: message.id },
    tracking: false,
    ...(message.attachments.length
      ? {
          attachments: message.attachments.map((file) => {
            const cid = bareContentId(file.contentId ?? "");
            return {
              filename: file.filename,
              content: toBase64(file.content),
              content_type: file.contentType || "application/octet-stream",
              ...(cid ? { content_id: cid } : {}),
            };
          }),
        }
      : {}),
  };
}

/** `X-Emailit-Signature`: hex HMAC-SHA256 of `${timestamp}.${rawBody}`, keyed by the full secret. */
export async function verifyEmailitSignature(
  secret: string,
  headers: Headers,
  body: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  const signature = headers.get(SIGNATURE_HEADER)?.trim().toLowerCase();
  const timestamp = headers.get(TIMESTAMP_HEADER)?.trim();
  if (!signature || !timestamp || !/^\d+$/.test(timestamp)) return false;
  if (Math.abs(nowSeconds - Number(timestamp)) > MAX_SKEW_SECONDS) return false;
  return safeEqual(signature, await hmacHex(secret, `${timestamp}.${body}`));
}

const TYPES: Record<string, NormalizedEvent["type"]> = {
  "email.delivered": "delivered",
  "email.attempted": "delayed",
  "email.bounced": "bounced",
  "email.complained": "complained",
  // Gave up or refused after accepting: the email failed, the address is not suppressed.
  "email.failed": "failed",
  "email.rejected": "failed",
};

/** The body is a list of 1 to 100 events; `event_id` makes each one unique. */
export function parseEmailitWebhook(body: string): Event[] {
  const payload: unknown = JSON.parse(body);
  const events: Event[] = [];
  for (const raw of Array.isArray(payload) ? payload : [payload]) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as { event_id?: unknown; type?: unknown; object?: Record<string, unknown> };
    const type = TYPES[asString(item.type) ?? ""];
    const object = item.object ?? {};
    const address = asString(object.to);
    const eventId = asString(item.event_id);
    if (!type || !address || !eventId) continue;
    const meta = (object.meta ?? (object.email as { meta?: unknown } | undefined)?.meta) as
      | Record<string, unknown>
      | undefined;
    const emailId = asString(meta?.sendkora_id);
    const providerMessageId = asString(object.id);
    const reason = asString(object.smtp_response);
    events.push({
      type,
      recipient: bareAddress(address),
      ...(emailId ? { emailId } : {}),
      ...(providerMessageId ? { providerMessageId } : {}),
      // Emailit's events carry no time of their own.
      occurredAt: new Date(),
      ...(reason ? { reason } : {}),
      dedupeKey: `emailit:${eventId}`,
    });
  }
  return events;
}

/** The records a domain needs at Emailit: the required ones only (MX and SPF of its return path, DKIM). */
export function emailitRecords(dns: unknown): DnsRecord[] {
  if (!Array.isArray(dns)) return [];
  const records: DnsRecord[] = [];
  for (const raw of dns) {
    const item = (raw ?? {}) as Record<string, unknown>;
    if (item.required === false) continue;
    const type = asString(item.type)?.toUpperCase();
    const name = asString(item.name)?.toLowerCase();
    const value = asString(item.value);
    if (!name || !value || (type !== "TXT" && type !== "CNAME" && type !== "MX")) continue;
    const purpose: DnsPurpose =
      type === "MX"
        ? "return_path"
        : /^v=spf1/i.test(value)
          ? "spf"
          : name.includes("._domainkey.")
            ? "dkim"
            : name.startsWith("_dmarc.")
              ? "dmarc"
              : "verification";
    records.push({
      purpose,
      type,
      name,
      value,
      ...(typeof item.priority === "number" ? { priority: item.priority } : {}),
    });
  }
  return records;
}

function emailitDomain(body: unknown): ProviderDomain {
  const id = asString((body as { id?: unknown } | undefined)?.id);
  if (!id) throw new ProviderError("emailit_rejected", "Unexpected answer from Emailit.", false);
  return {
    providerDomainId: id,
    records: emailitRecords((body as { dns_records?: unknown }).dns_records),
  };
}

/** Emailit: transactional and marketing, by its HTTP API (v2). */
export function emailit(options: EmailitOptions): Provider {
  const apiKey = options.apiKey.trim();
  const secrets = [apiKey, options.webhookSecret ?? ""];
  const request = options.fetch ?? fetch;

  async function call(
    method: string,
    path: string,
    body?: object,
    headers: Record<string, string> = {},
  ) {
    let response: Response;
    try {
      response = await request(`${BASE_URL}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json",
          ...(body ? { "Content-Type": "application/json" } : {}),
          ...headers,
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(15_000),
        redirect: "error",
      });
    } catch (error) {
      throw networkError("emailit", error, secrets);
    }
    const json: unknown = await response.json().catch(() => undefined);
    return { status: response.status, body: json };
  }
  const fail = ({ status, body }: { status: number; body: unknown }) =>
    httpError("emailit", status, redactSecrets(errorMessage(body, status), secrets));

  return {
    name: options.name ?? "emailit",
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
      if (!apiKey)
        throw new ProviderError("emailit_auth_failed", "The Emailit API key is missing.", false);
      // A retry of the same email is not sent twice by Emailit (kept 24 hours).
      const result = await call("POST", "/emails", emailitPayload(message), {
        "Idempotency-Key": message.id,
      });
      if (result.status >= 200 && result.status < 300)
        return { providerMessageId: asString((result.body as { id?: unknown })?.id) ?? message.id };
      throw fail(result);
    },

    domains: {
      async add(domain) {
        const created = await call("POST", "/domains", { name: domain });
        if (created.status >= 200 && created.status < 300) return emailitDomain(created.body);
        // Declared before: Emailit names the existing domain, read back with its records.
        const existing = asString(
          (created.body as { existing?: { id?: unknown } } | undefined)?.existing?.id,
        );
        if (created.status === 409 && existing) {
          const found = await call("GET", `/domains/${encodeURIComponent(existing)}`);
          if (found.status >= 200 && found.status < 300) return emailitDomain(found.body);
          throw fail(found);
        }
        throw fail(created);
      },
      async verify(_domain, providerDomainId) {
        const result = await call(
          "POST",
          `/domains/${encodeURIComponent(providerDomainId)}/verify`,
        );
        if (result.status >= 200 && result.status < 300)
          return (
            (result.body as { verification_status?: unknown } | undefined)?.verification_status ===
            "verified"
          );
        throw fail(result);
      },
    },

    async verifyWebhook(headers, body) {
      return options.webhookSecret
        ? verifyEmailitSignature(options.webhookSecret, headers, body)
        : false;
    },

    parseWebhook: parseEmailitWebhook,
  };
}
