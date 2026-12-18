/*
 * Mailgun, transactional and marketing, by its HTTP API (multipart forms). Ported from the
 * Sendkora v0 adapter onto fetch and Web Crypto. Webhooks are signed with the account's HTTP
 * webhook signing key: HMAC-SHA256 of timestamp + token.
 */
import type { DnsRecord, NormalizedEvent, OutboundMessage, Provider } from "../types.ts";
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
} from "../util.ts";

const MAX_SKEW_SECONDS = 15 * 60;

export type MailgunOptions = {
  apiKey: string;
  /** The sending domain declared at Mailgun, such as mg.acme.com. */
  domain: string;
  /** "eu" for a domain created in Mailgun's EU region. */
  region?: "us" | "eu";
  /** The HTTP webhook signing key (not the API key). */
  webhookSigningKey?: string;
  name?: string;
  fetch?: typeof fetch;
};

type Event = Omit<NormalizedEvent, "provider">;
type Answer = { status: number; body: unknown };

export function mailgunForm(message: OutboundMessage): FormData {
  const form = new FormData();
  form.append("from", message.from);
  for (const value of message.to) form.append("to", value);
  for (const value of message.cc) form.append("cc", value);
  for (const value of message.bcc) form.append("bcc", value);
  form.append("subject", message.subject);
  if (message.html !== undefined) form.append("html", message.html);
  if (message.text !== undefined) form.append("text", message.text);
  if (message.replyTo.length) form.append("h:Reply-To", message.replyTo.join(", "));
  for (const [name, value] of Object.entries(sanitizeHeaders(message.headers)))
    form.append(`h:${name}`, value);
  form.append("h:X-Sendkora-Email-ID", message.id);
  // User variables come back in every webhook: they carry the email's id.
  form.append("v:sendkora_email_id", message.id);
  form.append("o:tracking", "no");
  form.append("o:tracking-clicks", "no");
  form.append("o:tracking-opens", "no");
  for (const file of message.attachments) {
    const blob = new Blob([file.content.slice()], {
      type: file.contentType || "application/octet-stream",
    });
    const cid = bareContentId(file.contentId ?? "");
    // Mailgun references an inline image by its file name: `cid:<filename>`.
    if (cid) form.append("inline", blob, cid);
    else form.append("attachment", blob, file.filename);
  }
  return form;
}

const errorMessage = ({ status, body }: Answer) =>
  asString((body as { message?: unknown } | undefined)?.message) ??
  `Mailgun error (HTTP ${status})`;
const messageId = (value: unknown) => asString(value)?.replace(/^<+/, "").replace(/>+$/, "");

const EVENTS: Record<string, NormalizedEvent["type"]> = {
  delivered: "delivered",
  complained: "complained",
  unsubscribed: "unsubscribed",
  opened: "opened",
  clicked: "clicked",
};
// A failure without a severity (a suppressed send, say) is not a bounce of this message.
const FAILURES: Record<string, NormalizedEvent["type"]> = {
  permanent: "bounced",
  temporary: "soft_bounced",
};

/** Mailgun posts one event per webhook call. */
export function parseMailgunWebhook(body: string): Event[] {
  const payload = JSON.parse(body) as {
    signature?: { token?: unknown };
    "event-data"?: Record<string, unknown>;
  };
  const event = payload?.["event-data"];
  if (!event || typeof event !== "object") return [];
  const name = asString(event.event);
  const address = asString(event.recipient);
  if (!name || !address) return [];
  const status = (event["delivery-status"] ?? {}) as { message?: unknown; description?: unknown };
  const reason = asString(status.message) ?? asString(status.description);
  const type = name === "failed" ? FAILURES[String(event.severity)] : EVENTS[name];
  if (!type) return [];
  const recipient = bareAddress(address);
  const providerMessageId = messageId(
    (event.message as { headers?: { "message-id"?: unknown } } | undefined)?.headers?.[
      "message-id"
    ],
  );
  const emailId = asString(
    (event["user-variables"] as { sendkora_email_id?: unknown } | undefined)?.sendkora_email_id,
  );
  const at = Number(event.timestamp);
  return [
    {
      type,
      recipient,
      ...(emailId ? { emailId } : {}),
      ...(providerMessageId ? { providerMessageId } : {}),
      occurredAt: new Date(Number.isFinite(at) && at > 0 ? Math.round(at * 1000) : Date.now()),
      ...(reason && (type === "bounced" || type === "soft_bounced") ? { reason } : {}),
      dedupeKey: `mailgun:${asString(event.id) ?? `${asString(payload.signature?.token) ?? "-"}:${name}:${recipient}`}`,
    },
  ];
}

/** SPF and DKIM only: the CNAME is for tracking (off) and the MX for receiving (unused). */
function mailgunRecords(body: unknown): DnsRecord[] {
  const items = (body as { sending_dns_records?: unknown } | undefined)?.sending_dns_records;
  const records: DnsRecord[] = [];
  for (const raw of Array.isArray(items) ? items : []) {
    const item = (raw ?? {}) as Record<string, unknown>;
    const name = asString(item.name);
    const value = asString(item.value);
    if (asString(item.record_type)?.toUpperCase() !== "TXT" || !name || !value) continue;
    if (value.startsWith("v=spf1")) records.push({ purpose: "spf", type: "TXT", name, value });
    else if (name.includes("._domainkey."))
      records.push({ purpose: "dkim", type: "TXT", name, value });
  }
  return records;
}

export function mailgun(options: MailgunOptions): Provider {
  const apiKey = options.apiKey.trim();
  const domain = options.domain.trim();
  const base = options.region === "eu" ? "https://api.eu.mailgun.net" : "https://api.mailgun.net";
  const secrets = [apiKey, options.webhookSigningKey ?? ""];
  const request = options.fetch ?? fetch;

  async function call(method: string, path: string, form?: FormData): Promise<Answer> {
    let response: Response;
    try {
      response = await request(`${base}${path}`, {
        method,
        headers: { Authorization: `Basic ${btoa(`api:${apiKey}`)}`, Accept: "application/json" },
        ...(form ? { body: form } : {}),
        signal: AbortSignal.timeout(15_000),
        redirect: "error",
      });
    } catch (error) {
      throw networkError("mailgun", error, secrets);
    }
    const json: unknown = await response.json().catch(() => undefined);
    return { status: response.status, body: json };
  }
  const fail = (answer: Answer) =>
    httpError("mailgun", answer.status, redactSecrets(errorMessage(answer), secrets));
  const ok = (answer: Answer) => answer.status >= 200 && answer.status < 300;
  const path = (name: string) => `/v4/domains/${encodeURIComponent(name)}`;

  return {
    name: options.name ?? "mailgun",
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
      if (!apiKey || !domain)
        throw new ProviderError(
          "mailgun_auth_failed",
          "The Mailgun API key or domain is missing.",
          false,
        );
      const answer = await call(
        "POST",
        `/v3/${encodeURIComponent(domain)}/messages`,
        mailgunForm(message),
      );
      if (ok(answer))
        return {
          providerMessageId: messageId((answer.body as { id?: unknown })?.id) ?? message.id,
        };
      throw fail(answer);
    },

    domains: {
      async add(name) {
        const form = new FormData();
        form.append("name", name);
        const created = await call("POST", "/v4/domains", form);
        if (ok(created)) return { providerDomainId: name, records: mailgunRecords(created.body) };
        // Declared before: Mailgun refuses the duplicate, the domain is read back.
        if (created.status === 400 || created.status === 409) {
          const found = await call("GET", path(name));
          if (ok(found)) return { providerDomainId: name, records: mailgunRecords(found.body) };
        }
        throw fail(created);
      },
      async verify(_domain, providerDomainId) {
        const checked = await call("PUT", `${path(providerDomainId)}/verify`);
        if (!ok(checked)) throw fail(checked);
        return (
          (checked.body as { domain?: { state?: unknown } } | undefined)?.domain?.state === "active"
        );
      },
    },

    async verifyWebhook(_headers, body) {
      const key = options.webhookSigningKey?.trim();
      if (!key) return false;
      let signature: { timestamp?: unknown; token?: unknown; signature?: unknown };
      try {
        signature = (JSON.parse(body) as { signature?: typeof signature })?.signature ?? {};
      } catch {
        return false;
      }
      const timestamp = asString(signature.timestamp);
      const token = asString(signature.token);
      const provided = asString(signature.signature);
      if (!timestamp || !token || !provided) return false;
      const at = Number(timestamp);
      if (!Number.isFinite(at) || Math.abs(Date.now() / 1000 - at) > MAX_SKEW_SECONDS) return false;
      return safeEqual(provided.toLowerCase(), await hmacHex(key, timestamp + token));
    },

    parseWebhook: parseMailgunWebhook,
  };
}
