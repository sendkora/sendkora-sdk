/*
 * Brevo (ex-Sendinblue), transactional and marketing, by its v3 HTTP API. Ported from the
 * Sendkora v0 adapter onto fetch and Web Crypto. Webhooks authenticate with the Bearer token
 * set on the Brevo webhook (auth: { type: "bearer", token }).
 */
import type {
  DnsPurpose,
  DnsRecord,
  NormalizedEvent,
  OutboundMessage,
  Provider,
} from "../types.ts";
import { ProviderError } from "../types.ts";
import {
  asString,
  bareAddress,
  httpError,
  networkError,
  parseMailbox,
  redactSecrets,
  safeEqual,
  sanitizeHeaders,
  sha256Hex,
  toBase64,
} from "../util.ts";

const BASE_URL = "https://api.brevo.com/v3";

export type BrevoOptions = {
  apiKey: string;
  /** The Bearer token set on the Brevo webhook. */
  webhookSecret?: string;
  name?: string;
  fetch?: typeof fetch;
};

type Event = Omit<NormalizedEvent, "provider">;
type Answer = { status: number; body: unknown };

const mailbox = (value: string) => {
  const { address, name } = parseMailbox(value);
  return name ? { email: address, name } : { email: address };
};
const messageId = (value: unknown) => asString(value)?.replace(/^<+/, "").replace(/>+$/, "");

function errorMessage({ status, body }: Answer): string {
  const root = (body ?? {}) as { message?: unknown; code?: unknown };
  const message = asString(root.message) ?? `Brevo error (HTTP ${status})`;
  const code = asString(root.code);
  return code ? `${code}: ${message}` : message;
}

/** Brevo has no Content-ID field: the provider declares no inline images (see capabilities). */
export function brevoPayload(message: OutboundMessage) {
  const replyTo = message.replyTo[0];
  return {
    sender: mailbox(message.from),
    to: message.to.map(mailbox),
    ...(message.cc.length ? { cc: message.cc.map(mailbox) } : {}),
    ...(message.bcc.length ? { bcc: message.bcc.map(mailbox) } : {}),
    ...(replyTo ? { replyTo: mailbox(replyTo) } : {}),
    subject: message.subject,
    ...(message.html !== undefined ? { htmlContent: message.html } : {}),
    ...(message.text !== undefined ? { textContent: message.text } : {}),
    // X-Mailin-custom comes back in every webhook: it carries the email's id.
    headers: {
      ...sanitizeHeaders(message.headers),
      "X-Sendkora-Email-ID": message.id,
      "X-Mailin-custom": message.id,
    },
    ...(message.attachments.length
      ? {
          attachment: message.attachments.map((file) => ({
            name: file.filename,
            content: toBase64(file.content),
          })),
        }
      : {}),
  };
}

const EVENTS: Record<string, NormalizedEvent["type"]> = {
  delivered: "delivered",
  hardbounce: "bounced",
  invalid: "bounced",
  invalidemail: "bounced",
  blocked: "bounced",
  softbounce: "soft_bounced",
  deferred: "delayed",
  spam: "complained",
  complaint: "complained",
  unsubscribed: "unsubscribed",
  unsubscribe: "unsubscribed",
  opened: "opened",
  uniqueopened: "opened",
  click: "clicked",
  clicked: "clicked",
};

const seconds = (value: unknown) => {
  const parsed = Number(value);
  return value !== "" && value !== null && Number.isFinite(parsed) && parsed > 0
    ? parsed
    : undefined;
};

/** One event per item; Brevo posts one item, or a batch when batching is on. */
export async function parseBrevoWebhook(body: string): Promise<Event[]> {
  const payload: unknown = JSON.parse(body);
  const events: Event[] = [];
  for (const raw of Array.isArray(payload) ? payload : [payload]) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    const name = asString(item.event);
    const type = name ? EVENTS[name.toLowerCase().replace(/[_\s-]/g, "")] : undefined;
    const email = asString(item.email);
    if (!name || !type || !email) continue;
    const recipient = bareAddress(email);
    const providerMessageId = messageId(item["message-id"]);
    const emailId = asString(item["X-Mailin-custom"]);
    const at = seconds(item.ts_event) ?? seconds(item.ts);
    const epochMs = seconds(item.ts_epoch);
    const reason = asString(item.reason);
    const id = providerMessageId ?? (await sha256Hex(JSON.stringify(item)));
    events.push({
      type,
      recipient,
      ...(emailId ? { emailId } : {}),
      ...(providerMessageId ? { providerMessageId } : {}),
      occurredAt: new Date(at !== undefined ? at * 1000 : (epochMs ?? Date.now())),
      ...(reason ? { reason } : {}),
      dedupeKey: `brevo:${id}:${name}:${String(item.ts_event ?? item.ts ?? item.ts_epoch ?? "")}:${recipient}`,
    });
  }
  return events;
}

function purposeOf(key: string): DnsPurpose | undefined {
  const normalized = key.toLowerCase();
  if (normalized.includes("dkim")) return "dkim";
  if (normalized.includes("spf")) return "spf";
  if (normalized.includes("code")) return "verification";
  // DMARC is advised once for the domain by Sendkora itself (domains.ts).
  return undefined;
}

/** dns_records is an object keyed by record kind; host names are relative to the domain. */
function brevoRecords(domain: string, body: unknown): DnsRecord[] {
  const items = (body as { dns_records?: unknown } | undefined)?.dns_records;
  if (!items || typeof items !== "object") return [];
  const records: DnsRecord[] = [];
  for (const [key, raw] of Object.entries(items as Record<string, unknown>)) {
    const item = (raw ?? {}) as Record<string, unknown>;
    const purpose = purposeOf(key);
    const type = asString(item.type)?.toUpperCase();
    const value = asString(item.value);
    if (!purpose || (type !== "TXT" && type !== "CNAME") || !value) continue;
    const host = asString(item.host_name) ?? "@";
    const name =
      host === "@"
        ? domain
        : host === domain || host.endsWith(`.${domain}`)
          ? host
          : `${host}.${domain}`;
    records.push({ purpose, type, name, value });
  }
  return records;
}

export function brevo(options: BrevoOptions): Provider {
  const apiKey = options.apiKey.trim();
  const secrets = [apiKey, options.webhookSecret ?? ""];
  const request = options.fetch ?? fetch;

  async function call(method: string, path: string, body?: object): Promise<Answer> {
    let response: Response;
    try {
      response = await request(`${BASE_URL}${path}`, {
        method,
        headers: {
          "api-key": apiKey,
          Accept: "application/json",
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(15_000),
        redirect: "error",
      });
    } catch (error) {
      throw networkError("brevo", error, secrets);
    }
    const json: unknown = await response.json().catch(() => undefined);
    return { status: response.status, body: json };
  }
  const fail = (answer: Answer) =>
    httpError("brevo", answer.status, redactSecrets(errorMessage(answer), secrets));
  const ok = (answer: Answer) => answer.status >= 200 && answer.status < 300;
  const path = (domain: string) => `/senders/domains/${encodeURIComponent(domain)}`;

  return {
    name: options.name ?? "brevo",
    kinds: ["transactional", "marketing"],
    capabilities: {
      attachments: true,
      inlineImages: false,
      customHeaders: true,
      multipleReplyTo: false,
      maxRecipients: 50,
    },
    secrets,

    async send(message) {
      if (!apiKey)
        throw new ProviderError("brevo_auth_failed", "The Brevo API key is missing.", false);
      const answer = await call("POST", "/smtp/email", brevoPayload(message));
      if (ok(answer))
        return {
          providerMessageId:
            messageId((answer.body as { messageId?: unknown })?.messageId) ?? message.id,
        };
      throw fail(answer);
    },

    domains: {
      async add(domain) {
        const created = await call("POST", "/senders/domains", { name: domain });
        if (ok(created))
          return { providerDomainId: domain, records: brevoRecords(domain, created.body) };
        // Declared before: Brevo refuses the duplicate, the domain is read back.
        if (created.status === 400 || created.status === 409) {
          const found = await call("GET", path(domain));
          if (ok(found))
            return { providerDomainId: domain, records: brevoRecords(domain, found.body) };
        }
        throw fail(created);
      },
      async verify(_domain, providerDomainId) {
        // Asks Brevo to check the records now; a refusal only means "not yet", read below.
        const checked = await call("PUT", `${path(providerDomainId)}/authenticate`);
        if (checked.status === 401 || checked.status === 403) throw fail(checked);
        const found = await call("GET", path(providerDomainId));
        if (!ok(found)) throw fail(found);
        const state = (found.body ?? {}) as { verified?: unknown; authenticated?: unknown };
        return state.verified === true && state.authenticated === true;
      },
    },

    async verifyWebhook(headers) {
      const secret = options.webhookSecret?.trim();
      const token = /^Bearer\s+(.+)$/i
        .exec((headers.get("authorization") ?? "").trim())?.[1]
        ?.trim();
      return Boolean(secret && token && safeEqual(token, secret));
    },

    parseWebhook: parseBrevoWebhook,
  };
}
