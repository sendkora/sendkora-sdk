import { ProviderError } from "./types.ts";

/** Headers an app may not set: the provider or Sendkora writes them. */
const RESERVED_HEADERS = new Set([
  "authentication-results",
  "bcc",
  "cc",
  "content-disposition",
  "content-id",
  "content-length",
  "content-md5",
  "content-transfer-encoding",
  "content-type",
  "date",
  "delivered-to",
  "dkim-signature",
  "domainkey-signature",
  "envelope-to",
  "errors-to",
  "from",
  "message-id",
  "mime-version",
  "received",
  "received-spf",
  "reply-to",
  "return-path",
  "sender",
  "subject",
  "to",
  "x-envelope-to",
  "x-google-dkim-signature",
  "x-original-to",
  "x-received",
]);
const RESERVED_PREFIXES = ["arc-", "resent-", "x-ses-", "x-sendkora-"];
const LINE_BREAK = /[\r\n]/;

/** Drops reserved headers, header injection attempts and case-insensitive duplicates. */
export function sanitizeHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  const seen = new Set<string>();
  for (const [rawName, value] of Object.entries(headers)) {
    const name = rawName.trim();
    const lower = name.toLowerCase();
    if (
      !name ||
      typeof value !== "string" ||
      RESERVED_HEADERS.has(lower) ||
      RESERVED_PREFIXES.some((prefix) => lower.startsWith(prefix)) ||
      LINE_BREAK.test(name) ||
      LINE_BREAK.test(value) ||
      seen.has(lower)
    )
      continue;
    seen.add(lower);
    out[name] = value;
  }
  return out;
}

export type Mailbox = { address: string; name?: string };

/** "Name <a@b.c>" or "a@b.c". */
export function parseMailbox(value: string): Mailbox {
  const trimmed = value.trim();
  const match = /^(.*?)\s*<([^<>]+)>\s*$/.exec(trimmed);
  if (!match) return { address: trimmed };
  const name = (match[1] ?? "")
    .trim()
    .replace(/^"(.*)"$/, "$1")
    .trim();
  const address = (match[2] ?? "").trim();
  return name ? { address, name } : { address };
}

/** The address alone, lowercase: "Ada <Ada@X.com>" → "ada@x.com". */
export const bareAddress = (value: string) => parseMailbox(value).address.toLowerCase();

/** `<logo>` and `logo` both give `logo`. */
export const bareContentId = (contentId: string) =>
  contentId.trim().replace(/^<+/, "").replace(/>+$/, "");

/** Base64 without Buffer (edge runtimes), by chunks: spreading a large array overflows the stack. */
export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let start = 0; start < bytes.length; start += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
  return btoa(binary);
}

export function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/** Constant-time comparison of two secrets (webhook keys and signatures). */
export function safeEqual(a: string, b: string): boolean {
  const left = new TextEncoder().encode(a);
  const right = new TextEncoder().encode(b);
  let difference = left.length ^ right.length;
  for (let index = 0; index < left.length; index++)
    difference |= (left[index] ?? 0) ^ (right[index % Math.max(right.length, 1)] ?? 0);
  return difference === 0;
}

const hex = (buffer: ArrayBuffer) =>
  [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, "0")).join("");

export async function hmacBytes(
  secret: string | Uint8Array<ArrayBuffer>,
  body: string,
): Promise<ArrayBuffer> {
  const key = await crypto.subtle.importKey(
    "raw",
    typeof secret === "string" ? new TextEncoder().encode(secret) : secret,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
}

/** HMAC-SHA256 of a body, in hex: the signature most providers put on their webhooks. */
export const hmacHex = async (secret: string, body: string) => hex(await hmacBytes(secret, body));

export const sha256Hex = async (text: string) =>
  hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));

/** Replaces each non-empty secret with [redacted], the longest first: errors never leak a key. */
export function redactSecrets(message: string, secrets: readonly string[]): string {
  return secrets
    .filter((secret) => secret !== "")
    .sort((a, b) => b.length - a.length)
    .reduce((text, secret) => text.split(secret).join("[redacted]"), message);
}

export const asString = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() ? value.trim() : undefined;

/**
 * Turns an HTTP failure into a ProviderError. 408, 409, 429 and 5xx are temporary (retry the
 * same provider); everything else, authentication included, makes the route go on.
 */
export function httpError(provider: string, status: number, message: string): ProviderError {
  const temporary = status === 408 || status === 409 || status === 429 || status >= 500;
  const kind =
    status === 401 || status === 403 ? "auth_failed" : temporary ? "unavailable" : "rejected";
  return new ProviderError(`${provider}_${kind}`, message, temporary);
}

/** A network failure (DNS, timeout, reset): always temporary. */
export const networkError = (provider: string, error: unknown, secrets: readonly string[]) =>
  new ProviderError(
    `${provider}_unavailable`,
    redactSecrets((error as Error)?.message || `${provider} is unreachable`, secrets),
    true,
  );
