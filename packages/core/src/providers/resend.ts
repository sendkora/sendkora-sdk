/*
 * Resend, transactional and marketing, by its HTTP API (documentation read on 2026-12-29:
 * https://resend.com/docs). Sendkora's id travels as a tag and comes back in every webhook.
 * Webhooks are signed with Svix: HMAC-SHA256 of `id.timestamp.body`, keyed by the base64 part of
 * the `whsec_…` secret.
 */
import type {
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
  fromBase64,
  hmacBytes,
  httpError,
  networkError,
  redactSecrets,
  safeEqual,
  sanitizeHeaders,
  toBase64,
} from "../util.ts";

const BASE_URL = "https://api.resend.com";
const MAX_SKEW_SECONDS = 300;

export type ResendOptions = {
  apiKey: string;
  /** The `whsec_…` signing secret on the webhook's page. */
  webhookSecret?: string;
  name?: string;
  fetch?: typeof fetch;
};

type Event = Omit<NormalizedEvent, "provider">;
type Answer = { status: number; body: unknown };

export function resendPayload(message: OutboundMessage) {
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
    tags: [{ name: "sendkora_id", value: message.id }, ...message.tags],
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

const errorMessage = ({ status, body }: Answer) =>
  asString((body as { message?: unknown } | undefined)?.message) ?? `Resend error (HTTP ${status})`;

export async function verifyResendSignature(
  secret: string,
  headers: Headers,
  body: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  const id = headers.get("svix-id");
  const timestamp = headers.get("svix-timestamp");
  const signatures = headers.get("svix-signature");
  if (!id || !signatures || !timestamp || !/^\d+$/.test(timestamp)) return false;
  if (Math.abs(nowSeconds - Number(timestamp)) > MAX_SKEW_SECONDS) return false;
  const key = fromBase64(secret.trim().replace(/^whsec_/, ""));
  const expected = toBase64(new Uint8Array(await hmacBytes(key, `${id}.${timestamp}.${body}`)));
  // "v1,… v1,…": several while a secret is being replaced.
  return signatures.split(" ").some((signature) => safeEqual(signature, `v1,${expected}`));
}

const TYPES: Record<string, NormalizedEvent["type"]> = {
  "email.sent": "sent",
  "email.delivered": "delivered",
  "email.delivery_delayed": "delayed",
  "email.bounced": "bounced",
  // On Resend's own suppression list, after a hard bounce or a complaint: it was not sent.
  "email.suppressed": "bounced",
  "email.complained": "complained",
  "email.failed": "failed",
  "email.opened": "opened",
  "email.clicked": "clicked",
};

/** Resend posts one event per webhook call; `to` names the recipients it is about. */
export function parseResendWebhook(body: string): Event[] {
  const payload = JSON.parse(body) as {
    type?: unknown;
    created_at?: unknown;
    data?: Record<string, unknown>;
  };
  const name = asString(payload.type) ?? "";
  const data = payload.data ?? {};
  const providerMessageId = asString(data.email_id);
  let type = TYPES[name];
  if (!type || !providerMessageId || !Array.isArray(data.to)) return [];
  const part = (key: string) => (data[key] ?? {}) as Record<string, unknown>;
  const bounce = part("bounce");
  // Transient and Undetermined bounces may still deliver later: soft.
  if (name === "email.bounced" && bounce.type !== "Permanent") type = "soft_bounced";
  const [diagnostic] = Array.isArray(bounce.diagnosticCode) ? bounce.diagnosticCode : [];
  const reason =
    asString(diagnostic) ??
    asString(bounce.message) ??
    asString(part("suppressed").message) ??
    asString(part("failed").reason);
  const emailId = asString(part("tags").sendkora_id);
  const at = asString(payload.created_at) ?? "";
  const occurredAt = new Date(at);
  return data.to.flatMap((address: unknown) => {
    const recipient = bareAddress(asString(address) ?? "");
    if (!recipient) return [];
    return {
      type,
      recipient,
      ...(emailId ? { emailId } : {}),
      providerMessageId,
      occurredAt: Number.isNaN(occurredAt.getTime()) ? new Date() : occurredAt,
      ...(reason ? { reason } : {}),
      dedupeKey: `resend:${providerMessageId}:${name}:${at}:${recipient}`,
    };
  });
}

/** Resend writes names from the root domain: "send.mail" for mail.acme.com. */
function fullName(domain: string, name: string): string {
  if (name === domain || name.endsWith(`.${domain}`)) return name;
  const labels = name.split(".");
  const parts = domain.split(".");
  // The end of the name repeats the start of the domain.
  for (let count = Math.min(labels.length - 1, parts.length); count > 0; count--)
    if (labels.slice(-count).join(".") === parts.slice(0, count).join("."))
      return [...labels.slice(0, -count), domain].join(".");
  return `${name}.${domain}`;
}

/** DKIM and the return path only: tracking stays off and receiving is not used. */
export function resendRecords(domain: string, items: unknown): DnsRecord[] {
  const records: DnsRecord[] = [];
  for (const raw of Array.isArray(items) ? items : []) {
    const item = (raw ?? {}) as Record<string, unknown>;
    const kind = asString(item.record)?.toUpperCase();
    const type = asString(item.type)?.toUpperCase();
    const name = asString(item.name)?.toLowerCase();
    const value = asString(item.value)?.replace(/^"(.*)"$/, "$1");
    if (!name || !value || (kind !== "DKIM" && kind !== "SPF")) continue;
    if (type !== "TXT" && type !== "CNAME" && type !== "MX") continue;
    records.push({
      purpose: kind === "DKIM" ? "dkim" : type === "TXT" ? "spf" : "return_path",
      type,
      name: fullName(domain, name),
      value,
      ...(typeof item.priority === "number" ? { priority: item.priority } : {}),
    });
  }
  return records;
}

function resendDomain(domain: string, body: unknown): ProviderDomain {
  const { id, records } = (body ?? {}) as { id?: unknown; records?: unknown };
  const providerDomainId = asString(id);
  if (!providerDomainId)
    throw new ProviderError("resend_rejected", "Unexpected answer from Resend.", false);
  return { providerDomainId, records: resendRecords(domain, records) };
}

export function resend(options: ResendOptions): Provider {
  const apiKey = options.apiKey.trim();
  const secrets = [apiKey, options.webhookSecret ?? ""];
  const request = options.fetch ?? fetch;

  async function call(
    method: string,
    path: string,
    body?: object,
    headers: Record<string, string> = {},
  ): Promise<Answer> {
    let response: Response;
    try {
      response = await request(`${BASE_URL}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json",
          // Resend answers 403 without one, and Cloudflare Workers send none.
          "User-Agent": "sendkora",
          ...(body ? { "Content-Type": "application/json" } : {}),
          ...headers,
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(15_000),
        redirect: "error",
      });
    } catch (error) {
      throw networkError("resend", error, secrets);
    }
    const json: unknown = await response.json().catch(() => undefined);
    return { status: response.status, body: json };
  }
  const fail = (answer: Answer) =>
    httpError("resend", answer.status, redactSecrets(errorMessage(answer), secrets));
  const ok = (answer: Answer) => answer.status >= 200 && answer.status < 300;
  const path = (id: string) => `/domains/${encodeURIComponent(id)}`;

  /** The id of a domain already declared in this account. */
  async function find(domain: string): Promise<string | undefined> {
    let after = "";
    do {
      const page = await call("GET", `/domains?limit=100${after}`);
      if (!ok(page)) return undefined;
      const { data, has_more } = (page.body ?? {}) as { data?: unknown; has_more?: unknown };
      const items = (Array.isArray(data) ? data : []) as { id?: unknown; name?: unknown }[];
      const match = items.find((item) => asString(item.name)?.toLowerCase() === domain);
      if (match) return asString(match.id);
      const last = asString(items.at(-1)?.id);
      after = has_more === true && last ? `&after=${encodeURIComponent(last)}` : "";
    } while (after);
    return undefined;
  }

  return {
    name: options.name ?? "resend",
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
        throw new ProviderError("resend_auth_failed", "The Resend API key is missing.", false);
      // A retry of the same email is not sent twice by Resend (kept 24 hours).
      const answer = await call("POST", "/emails", resendPayload(message), {
        "Idempotency-Key": message.id,
      });
      if (ok(answer))
        return { providerMessageId: asString((answer.body as { id?: unknown })?.id) ?? message.id };
      throw fail(answer);
    },

    domains: {
      async add(domain) {
        const created = await call("POST", "/domains", { name: domain });
        if (ok(created)) return resendDomain(domain, created.body);
        // Declared before: Resend refuses the duplicate without its id, the list has it.
        const id = created.status === 403 ? await find(domain) : undefined;
        if (!id) throw fail(created);
        const found = await call("GET", path(id));
        if (!ok(found)) throw fail(found);
        return resendDomain(domain, found.body);
      },
      async verify(_domain, providerDomainId) {
        // Asks Resend to check the records, which takes a moment: the status says where it is.
        const asked = await call("POST", `${path(providerDomainId)}/verify`);
        if (!ok(asked)) throw fail(asked);
        const found = await call("GET", path(providerDomainId));
        if (!ok(found)) throw fail(found);
        return (found.body as { status?: unknown } | undefined)?.status === "verified";
      },
    },

    async verifyWebhook(headers, body) {
      return options.webhookSecret
        ? verifyResendSignature(options.webhookSecret, headers, body)
        : false;
    },

    parseWebhook: parseResendWebhook,
  };
}
