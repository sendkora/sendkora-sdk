/*
 * The input of `send()`, in Resend's shape (camelCase, like resend-node) plus Sendkora's own
 * fields. Rules ported from the Sendkora app's API (packages/shared/src/email-request.ts).
 */
import type { EmailKind, OutboundAttachment, OutboundMessage, Tag } from "./types.ts";
import { fromBase64, sanitizeHeaders } from "./util.ts";

export const MAX_RECIPIENTS = 50;

export type SendAttachment = {
  filename: string;
  /** Bytes, or their base64 text. */
  content: string | Uint8Array;
  contentType?: string;
  /** For an inline image referenced as `cid:<contentId>` in the html. */
  contentId?: string;
};

export type SendInput = {
  from: string;
  to: string | string[];
  cc?: string | string[];
  bcc?: string | string[];
  replyTo?: string | string[];
  subject: string;
  html?: string;
  text?: string;
  /** A React Email element, rendered with react-email (or @react-email/render): install one to use this field. */
  react?: unknown;
  headers?: Record<string, string>;
  attachments?: SendAttachment[];
  tags?: Tag[];
  /** Picks the route; `transactional` by default. */
  kind?: EmailKind;
  /** The notification category, for preferences. */
  category?: string;
  /** The same key sends once: a retried call returns the first result. */
  idempotencyKey?: string;
  /** The app's customer, for multi-tenant apps. */
  tenant?: string;
  /** Not before this date: a Date, or ISO 8601 with its time zone. Needs a `queue`. */
  scheduledAt?: Date | string;
};

export type SendErrorName =
  | "validation_error"
  | "no_provider"
  | "provider_error"
  | "mailpit_unavailable"
  | "missing_dependency"
  | "queue_unavailable"
  | "internal_error";

/** Resend's error shape. Never carries a key: messages pass through the provider's masks. */
export type SendError = { name: SendErrorName; message: string; statusCode: number };

// One address and nothing else: no list, group or comment a provider could read as another
// address than the one checked here (suppressions, recipient cap).
const EMAIL = /^[\p{L}\p{N}.!#$%&'*+/=?^_`{|}~-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+$/u;
const MAILBOX = /^(?:"[^"\\]*"|[^"\\<>()[\]@,;:]*)\s*<([^<>]*)>$/u;
const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/;
const TAG = /^[A-Za-z0-9_-]{1,256}$/;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const ADDRESS_FORMAT = "`email@example.com` or `Name <email@example.com>`";

class Invalid extends Error {}
const invalid = (message: string): never => {
  throw new Invalid(message);
};

const isMailbox = (value: string) => EMAIL.test(MAILBOX.exec(value)?.[1] ?? value);

function noLineBreak(value: string, field: string): string {
  if (/[\r\n]/.test(value)) invalid(`\`${field}\` must not contain line breaks.`);
  return value;
}

function mailbox(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) return invalid(`Missing \`${field}\` field.`);
  const address = noLineBreak(value, field).trim();
  if (!isMailbox(address))
    invalid(`Invalid \`${field}\` field. The address must follow the ${ADDRESS_FORMAT} format.`);
  return address;
}

function mailboxes(value: unknown, field: string, required: boolean): string[] {
  if (value === undefined || value === null)
    return required ? invalid(`Missing \`${field}\` field.`) : [];
  const list = typeof value === "string" ? [value] : value;
  if (!Array.isArray(list))
    return invalid(`The \`${field}\` field must be a string or an array of strings.`);
  if (required && list.length === 0) invalid(`Missing \`${field}\` field.`);
  return list.map((item) => mailbox(item, field));
}

function attachment(item: SendAttachment): OutboundAttachment {
  if (typeof item?.filename !== "string" || !item.filename.trim())
    invalid("Each attachment needs a `filename`.");
  let content: Uint8Array;
  if (item.content instanceof Uint8Array) content = item.content;
  else if (typeof item.content === "string") {
    const text = item.content.replace(/\s+/g, "");
    if (text.length % 4 !== 0 || !BASE64.test(text))
      invalid("Attachment `content` must be bytes or valid base64.");
    content = fromBase64(text);
  } else return invalid("Each attachment needs a `content`.");
  return {
    filename: noLineBreak(item.filename, "filename"),
    content,
    ...(item.contentType ? { contentType: noLineBreak(item.contentType, "contentType") } : {}),
    ...(item.contentId ? { contentId: noLineBreak(item.contentId, "contentId") } : {}),
  };
}

/** JavaScript callers can pass anything: a wrong shape is a validation error, not a TypeError. */
function list<T>(value: T[] | undefined, field: string): T[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : invalid(`The \`${field}\` field must be an array.`);
}

function read(input: SendInput, id: string): OutboundMessage {
  if (!input || typeof input !== "object")
    invalid("The email must be an object with `from`, `to` and `subject`.");
  if (
    input.headers !== undefined &&
    (typeof input.headers !== "object" || Array.isArray(input.headers))
  )
    invalid("The `headers` field must be an object of header names and values.");
  const tags = list(input.tags, "tags");
  const attachments = list(input.attachments, "attachments");
  const kind = input.kind ?? "transactional";
  if (kind !== "transactional" && kind !== "marketing")
    invalid("The `kind` field must be `transactional` or `marketing`.");
  const from = mailbox(input.from, "from");
  const to = mailboxes(input.to, "to", true);
  const cc = mailboxes(input.cc, "cc", false);
  const bcc = mailboxes(input.bcc, "bcc", false);
  const recipients = to.length + cc.length + bcc.length;
  if (recipients > MAX_RECIPIENTS)
    invalid(`An email cannot have more than ${MAX_RECIPIENTS} recipients.`);
  // The one-click unsubscribe link belongs to one person: marketing goes out one by one.
  if (kind === "marketing" && recipients > 1)
    invalid("A marketing email goes to one recipient at a time: send one email per person.");
  if (typeof input.subject !== "string") invalid("Missing `subject` field.");
  const subject = noLineBreak(input.subject, "subject");
  if (!input.html && !input.text) invalid("Missing `html`, `text` or `react` field.");

  for (const name of Object.keys(input.headers ?? {}))
    if (!HEADER_NAME.test(name)) invalid(`Invalid header name \`${name}\`.`);
  for (const tag of tags)
    if (!TAG.test(tag?.name ?? "") || !TAG.test(tag?.value ?? ""))
      invalid(
        "Tags need a `name` and a `value` made of ASCII letters, numbers, underscores or dashes (256 characters at most).",
      );

  return {
    id,
    kind,
    from,
    to,
    cc,
    bcc,
    replyTo: mailboxes(input.replyTo, "replyTo", false),
    subject,
    ...(input.html ? { html: input.html } : {}),
    ...(input.text ? { text: input.text } : {}),
    headers: sanitizeHeaders(input.headers ?? {}),
    attachments: attachments.map(attachment),
    tags: tags.map(({ name, value }) => ({ name, value })),
    ...(input.tenant ? { tenant: input.tenant } : {}),
  };
}

// Without a time zone, the date would depend on the server's.
const ISO_DATE = /^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:?\d{2})$/i;

/** The date of `scheduledAt`, or null when it is not one. */
export function readDate(value: unknown): Date | null {
  if (!(value instanceof Date) && !(typeof value === "string" && ISO_DATE.test(value))) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Checks the input of `send()` and turns it into the message providers receive. */
export function toOutbound(
  input: SendInput,
  id: string,
): { message: OutboundMessage } | { error: SendError } {
  try {
    return { message: read(input, id) };
  } catch (error) {
    if (!(error instanceof Invalid)) throw error;
    return { error: { name: "validation_error", message: error.message, statusCode: 422 } };
  }
}
