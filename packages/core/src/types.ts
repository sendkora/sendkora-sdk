/** Transactional (codes, receipts…) or marketing: each kind has its own route. */
export type EmailKind = "transactional" | "marketing";

export type OutboundAttachment = {
  filename: string;
  content: Uint8Array;
  contentType?: string;
  /** Set for an inline image referenced as `cid:<contentId>` in the html. */
  contentId?: string;
};

export type Tag = { name: string; value: string };

/** One email as Sendkora hands it to a provider, whatever the provider. */
export type OutboundMessage = {
  /** Sendkora's id for the email: carried to the provider so its webhooks can be matched. */
  id: string;
  kind: EmailKind;
  from: string;
  to: string[];
  cc: string[];
  bcc: string[];
  replyTo: string[];
  subject: string;
  html?: string;
  text?: string;
  /** Custom headers only: reserved headers are dropped before sending. */
  headers: Record<string, string>;
  attachments: OutboundAttachment[];
  tags: Tag[];
  /** The app's customer, for providers that isolate them (Amazon SES tenants). */
  tenant?: string;
};

/** What a provider can send: the route skips a provider that cannot send a message. */
export type Capabilities = {
  attachments: boolean;
  inlineImages: boolean;
  customHeaders: boolean;
  /** More than one Reply-To address. */
  multipleReplyTo: boolean;
  /** Recipients (to, cc and bcc together) in one call. */
  maxRecipients: number;
};

/** The events of every provider, in one format. */
export type EventType =
  | "sent"
  | "delivered"
  | "delayed"
  | "soft_bounced"
  | "bounced"
  | "complained"
  | "failed"
  | "opened"
  | "clicked"
  | "unsubscribed";

export type NormalizedEvent = {
  type: EventType;
  /** Filled in by the webhook handler: the provider that sent the event. */
  provider: string;
  /** The recipient concerned, lowercase. */
  recipient: string;
  /** Sendkora's email id when the provider echoes it. */
  emailId?: string;
  providerMessageId?: string;
  tenant?: string;
  occurredAt: Date;
  reason?: string;
  /** Unique for this provider event: the same webhook received twice is applied once. */
  dedupeKey: string;
};

export type SendResult = {
  providerMessageId: string;
};

/** What a DNS record is for. */
export type DnsPurpose = "verification" | "spf" | "dkim" | "return_path" | "dmarc";

/** A DNS record a domain must publish. */
export type DnsRecord = {
  purpose: DnsPurpose;
  type: "TXT" | "CNAME" | "MX";
  /** The full name ("emailit._domainkey.acme.com"). */
  name: string;
  value: string;
  priority?: number;
};

/** A domain at a provider: its id there and the records it asks for. */
export type ProviderDomain = { providerDomainId: string; records: DnsRecord[] };

/** A provider that declares sending domains by its API. */
export type DomainSupport = {
  /** Declares the domain, or finds it when it is already declared there. */
  add(domain: string): Promise<ProviderDomain>;
  /** Asks the provider to check the records: true once it can send from the domain. */
  verify(domain: string, providerDomainId: string): Promise<boolean>;
};

export type Provider = {
  /** How routes name this provider; two providers of one app never share a name. */
  name: string;
  /** The kinds of email this provider accepts (ZeptoMail: transactional only). */
  kinds: EmailKind[];
  capabilities: Capabilities;
  /** Keys and secrets of this provider: masked in every error Sendkora returns or logs. */
  secrets?: string[];
  send(message: OutboundMessage): Promise<SendResult>;
  /** Incoming webhooks: checks the request comes from the provider, then reads its events. */
  verifyWebhook?(headers: Headers, body: string): boolean | Promise<boolean>;
  /**
   * True for the call a provider makes, before it can sign, to check that the address answers 200.
   * It gets its 200; nothing in it is read.
   */
  isWebhookProbe?(headers: Headers): boolean;
  /** Events without `provider`: the webhook handler sets it. */
  parseWebhook?(
    body: string,
  ): Omit<NormalizedEvent, "provider">[] | Promise<Omit<NormalizedEvent, "provider">[]>;
  domains?: DomainSupport;
};

/** Types a provider written by an app, without changing it. */
export const defineProvider = <P extends Provider>(provider: P): P => provider;

/**
 * A provider refused or failed. Temporary (network, rate limit, 5xx): retry the same provider
 * later. Permanent (authentication, rejected request): go on to the next provider at once.
 */
export class ProviderError extends Error {
  readonly code: string;
  readonly temporary: boolean;

  constructor(code: string, message: string, temporary: boolean) {
    super(message);
    this.name = "ProviderError";
    this.code = code;
    this.temporary = temporary;
  }
}
