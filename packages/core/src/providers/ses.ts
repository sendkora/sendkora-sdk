/*
 * Amazon SES by its v2 HTTP API, signed with aws4fetch (an optional peer: no AWS SDK). Events
 * come through an SNS topic. Ported from the Sendkora v0 adapter, and checked against the AWS
 * documentation of SendEmail, CreateEmailIdentity and SES event publishing.
 */
import type { NormalizedEvent, OutboundMessage, Provider } from "../types.ts";
import { ProviderError } from "../types.ts";
import {
  asString,
  bareAddress,
  bareContentId,
  httpError,
  networkError,
  parseMailbox,
  redactSecrets,
  sanitizeHeaders,
  toBase64,
} from "../util.ts";
import { isStrictSnsUrl, regionOfTopicArn, verifySnsMessage } from "./sns.ts";

export type SesOptions = {
  /** The region of the SES account, such as eu-north-1. */
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  /** The configuration set that publishes events to the SNS topic. */
  configurationSet?: string;
  /** The SNS topic whose messages the webhook accepts; without it every webhook is refused. */
  topicArn?: string;
  /** Pass the email's tenant as an SES tenant (the tenants must exist in SES first). */
  useTenants?: boolean;
  name?: string;
  fetch?: typeof fetch;
};

type Event = Omit<NormalizedEvent, "provider">;
type Answer = { status: number; body: unknown; type: string | undefined };

const SPECIALS = /[()<>[\]:;@\\,."]/;

/** SES wants RFC 2047 for a display name that is not ASCII, and quotes for specials. */
function address(value: string): string {
  const { address: bare, name } = parseMailbox(value);
  if (!name) return bare;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: ASCII range check
  if (/[^\x00-\x7f]/.test(name))
    return `=?UTF-8?B?${toBase64(new TextEncoder().encode(name))}?= <${bare}>`;
  return SPECIALS.test(name)
    ? `"${name.replace(/(["\\])/g, "\\$1")}" <${bare}>`
    : `${name} <${bare}>`;
}

const text = (data: string) => ({ Data: data, Charset: "UTF-8" });

export function sesPayload(message: OutboundMessage, options: SesOptions) {
  const headers = Object.entries(sanitizeHeaders(message.headers)).map(([Name, Value]) => ({
    Name,
    Value,
  }));
  return {
    FromEmailAddress: address(message.from),
    Destination: {
      ToAddresses: message.to.map(address),
      ...(message.cc.length ? { CcAddresses: message.cc.map(address) } : {}),
      ...(message.bcc.length ? { BccAddresses: message.bcc.map(address) } : {}),
    },
    ...(message.replyTo.length ? { ReplyToAddresses: message.replyTo.map(address) } : {}),
    ...(options.configurationSet ? { ConfigurationSetName: options.configurationSet } : {}),
    Content: {
      Simple: {
        Subject: text(message.subject),
        Body: {
          ...(message.html !== undefined ? { Html: text(message.html) } : {}),
          ...(message.text !== undefined ? { Text: text(message.text) } : {}),
        },
        ...(headers.length ? { Headers: headers } : {}),
        ...(message.attachments.length
          ? {
              Attachments: message.attachments.map((file) => {
                const contentId = bareContentId(file.contentId ?? "");
                return {
                  FileName: file.filename,
                  RawContent: toBase64(file.content),
                  ...(file.contentType ? { ContentType: file.contentType } : {}),
                  ...(contentId
                    ? { ContentDisposition: "INLINE", ContentId: contentId }
                    : { ContentDisposition: "ATTACHMENT" }),
                };
              }),
            }
          : {}),
      },
    },
    // The SES event carries its tags back: sendkora_id finds the email without a lookup.
    EmailTags: [
      { Name: "sendkora_id", Value: message.id },
      ...message.tags.map((tag) => ({ Name: tag.name, Value: tag.value })),
    ],
    ...(options.useTenants && message.tenant ? { TenantName: message.tenant } : {}),
  };
}

function errorMessage({ status, body, type }: Answer): string {
  const root = (body ?? {}) as { message?: unknown; Message?: unknown };
  const message =
    asString(root.message) ?? asString(root.Message) ?? `Amazon SES error (HTTP ${status})`;
  const kind = type?.split(":")[0];
  return kind ? `${kind}: ${message}` : message;
}

type SesMail = {
  messageId?: unknown;
  timestamp?: unknown;
  destination?: unknown;
  tags?: Record<string, unknown>;
};
type SesRecipient = { emailAddress?: unknown; diagnosticCode?: unknown };
type SesEvent = Record<string, unknown> & {
  eventType?: unknown;
  notificationType?: unknown;
  mail?: SesMail;
};

const time = (value: unknown) => {
  const date = typeof value === "string" ? new Date(value) : undefined;
  return date && !Number.isNaN(date.getTime()) ? date : undefined;
};
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** The event type, its detail object and the recipients it names (all of them when it names none). */
function readEvent(
  event: SesEvent,
):
  | { type: NormalizedEvent["type"]; detail: Record<string, unknown>; people: SesRecipient[] }
  | undefined {
  const kind = asString(event.eventType) ?? asString(event.notificationType);
  const of = (key: string) => (event[key] ?? {}) as Record<string, unknown>;
  const named = (items: unknown) =>
    list(items).map((item) =>
      typeof item === "string" ? { emailAddress: item } : (item as SesRecipient),
    );
  switch (kind) {
    case "Send":
      return { type: "sent", detail: of("send"), people: [] };
    case "Delivery":
      return {
        type: "delivered",
        detail: of("delivery"),
        people: named(of("delivery").recipients),
      };
    case "Bounce": {
      const bounce = of("bounce");
      // Transient and Undetermined bounces may still deliver later: soft.
      const type = bounce.bounceType === "Permanent" ? "bounced" : "soft_bounced";
      return { type, detail: bounce, people: named(bounce.bouncedRecipients) };
    }
    case "Complaint":
      return {
        type: "complained",
        detail: of("complaint"),
        people: named(of("complaint").complainedRecipients),
      };
    case "DeliveryDelay":
      return {
        type: "delayed",
        detail: of("deliveryDelay"),
        people: named(of("deliveryDelay").delayedRecipients),
      };
    case "Reject":
      return { type: "failed", detail: of("reject"), people: [] };
    case "Rendering Failure":
      return { type: "failed", detail: of("failure"), people: [] };
    case "Open":
      return { type: "opened", detail: of("open"), people: [] };
    case "Click":
      return { type: "clicked", detail: of("click"), people: [] };
    default:
      return undefined;
  }
}

function sesEvents(snsMessageId: string, event: SesEvent): Event[] {
  const read = readEvent(event);
  if (!read) return [];
  const mail = event.mail ?? {};
  const people = read.people.length
    ? read.people
    : list(mail.destination).map((emailAddress) => ({ emailAddress }) as SesRecipient);
  const emailId = asString(list(mail.tags?.sendkora_id)[0]);
  const providerMessageId = asString(mail.messageId);
  const occurredAt = time(read.detail.timestamp) ?? time(mail.timestamp) ?? new Date();
  const shared =
    asString(read.detail.reason) ??
    asString(read.detail.errorMessage) ??
    asString(read.detail.delayType);
  const seen = new Set<string>();
  const events: Event[] = [];
  for (const person of people) {
    const raw = asString(person.emailAddress);
    if (!raw) continue;
    const recipient = bareAddress(raw);
    if (seen.has(recipient)) continue;
    seen.add(recipient);
    const reason = asString(person.diagnosticCode) ?? shared;
    events.push({
      type: read.type,
      recipient,
      ...(emailId ? { emailId } : {}),
      ...(providerMessageId ? { providerMessageId } : {}),
      occurredAt,
      ...(reason ? { reason } : {}),
      dedupeKey: `ses:${snsMessageId}:${recipient}`,
    });
  }
  return events;
}

export function ses(options: SesOptions): Provider {
  const secrets = [options.secretAccessKey, options.sessionToken ?? ""];
  const request = options.fetch ?? fetch;
  const base = `https://email.${options.region}.amazonaws.com/v2/email`;

  async function call(method: string, path: string, body?: object): Promise<Answer> {
    let sign: (url: string, init: RequestInit) => Promise<Request>;
    try {
      const { AwsClient } = await import("aws4fetch");
      const client = new AwsClient({
        accessKeyId: options.accessKeyId,
        secretAccessKey: options.secretAccessKey,
        ...(options.sessionToken ? { sessionToken: options.sessionToken } : {}),
        region: options.region,
        service: "ses",
        retries: 0,
      });
      sign = (url, init) => client.sign(url, init);
    } catch {
      throw new ProviderError(
        "ses_missing_dependency",
        "Install aws4fetch to use Amazon SES.",
        false,
      );
    }
    let response: Response;
    try {
      const signed = await sign(`${base}${path}`, {
        method,
        headers: {
          Accept: "application/json",
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      response = await request(signed, { signal: AbortSignal.timeout(15_000), redirect: "error" });
    } catch (error) {
      throw networkError("ses", error, secrets);
    }
    const json: unknown = await response.json().catch(() => undefined);
    return {
      status: response.status,
      body: json,
      type: response.headers.get("x-amzn-errortype") ?? undefined,
    };
  }
  const fail = (answer: Answer) =>
    httpError("ses", answer.status, redactSecrets(errorMessage(answer), secrets));
  const ok = (answer: Answer) => answer.status >= 200 && answer.status < 300;

  const identity = (domain: string, body: unknown) => ({
    providerDomainId: domain,
    records: list(
      (body as { DkimAttributes?: { Tokens?: unknown } } | undefined)?.DkimAttributes?.Tokens,
    )
      .map(asString)
      .filter((token): token is string => Boolean(token))
      .map((token) => ({
        purpose: "dkim" as const,
        type: "CNAME" as const,
        name: `${token}._domainkey.${domain}`,
        value: `${token}.dkim.amazonses.com`,
      })),
  });

  return {
    name: options.name ?? "ses",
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
      const answer = await call("POST", "/outbound-emails", sesPayload(message, options));
      if (ok(answer))
        return {
          providerMessageId:
            asString((answer.body as { MessageId?: unknown })?.MessageId) ?? message.id,
        };
      throw fail(answer);
    },

    domains: {
      async add(domain) {
        const created = await call("POST", "/identities", { EmailIdentity: domain });
        if (ok(created)) return identity(domain, created.body);
        const exists =
          created.type?.startsWith("AlreadyExistsException") ||
          /already exist/i.test(errorMessage(created));
        if ((created.status === 400 || created.status === 409) && exists) {
          const found = await call("GET", `/identities/${encodeURIComponent(domain)}`);
          if (ok(found)) return identity(domain, found.body);
          throw fail(found);
        }
        throw fail(created);
      },
      async verify(_domain, providerDomainId) {
        const found = await call("GET", `/identities/${encodeURIComponent(providerDomainId)}`);
        if (ok(found))
          return (
            (found.body as { VerifiedForSendingStatus?: unknown })?.VerifiedForSendingStatus ===
            true
          );
        throw fail(found);
      },
    },

    async verifyWebhook(_headers, body) {
      let message: unknown;
      try {
        message = JSON.parse(body);
      } catch {
        return false;
      }
      if (!message || typeof message !== "object") return false;
      return verifySnsMessage(message as Record<string, unknown>, {
        topicArn: options.topicArn,
        fetch: request,
      });
    },

    async parseWebhook(body) {
      const message = JSON.parse(body) as Record<string, unknown>;
      if (message.Type === "SubscriptionConfirmation") {
        // Confirming subscribes the topic: only the app's topic, only on its SNS address.
        const region = regionOfTopicArn(options.topicArn);
        if (
          message.TopicArn !== options.topicArn ||
          !region ||
          !isStrictSnsUrl(message.SubscribeURL, region)
        )
          throw new Error(
            "Refused SNS subscription: the topic or its address is not the configured one.",
          );
        const answer = await request(message.SubscribeURL, {
          signal: AbortSignal.timeout(15_000),
          redirect: "error",
        });
        if (!answer.ok)
          throw new Error(`SNS subscription confirmation failed (HTTP ${answer.status}).`);
        return [];
      }
      if (message.Type !== "Notification" || typeof message.Message !== "string") return [];
      const event = JSON.parse(message.Message) as SesEvent;
      return sesEvents(asString(message.MessageId) ?? "", event);
    },
  };
}
