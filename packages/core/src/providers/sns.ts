/*
 * Amazon SNS message signatures (versions 1 and 2), with Web Crypto only so SES webhooks also
 * run on edge runtimes. Ported from the Sendkora v0 (sesSns.ts), which used node:crypto.
 * https://docs.aws.amazon.com/sns/latest/dg/sns-verify-signature-of-message.html
 */
import { fromBase64 } from "../util.ts";

const NOTIFICATION_FIELDS = ["Message", "MessageId", "Subject", "Timestamp", "TopicArn", "Type"];
const CONFIRMATION_FIELDS = [
  "Message",
  "MessageId",
  "SubscribeURL",
  "Timestamp",
  "Token",
  "TopicArn",
  "Type",
];
const HASHES: Record<string, string> = { "1": "SHA-1", "2": "SHA-256" };
const CERT_CACHE_MAX = 20;

export type SnsMessage = Record<string, unknown>;

/** Exact host sns.<region>.amazonaws.com, https, no credentials, no port. */
export function isStrictSnsUrl(
  value: unknown,
  region: string,
  options: { pem?: boolean } = {},
): value is string {
  if (typeof value !== "string" || !region) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (
    url.protocol === "https:" &&
    !url.username &&
    !url.password &&
    !url.port &&
    url.hostname === `sns.${region}.amazonaws.com` &&
    (!options.pem || url.pathname.endsWith(".pem"))
  );
}

/** The region of arn:aws:sns:<region>:<account>:<name>. */
export function regionOfTopicArn(topicArn: unknown): string | undefined {
  if (typeof topicArn !== "string") return undefined;
  const parts = topicArn.split(":");
  return parts.length === 6 && parts[0] === "arn" && parts[2] === "sns" ? parts[3] : undefined;
}

function canonicalString(message: SnsMessage): string | undefined {
  const fields =
    message.Type === "Notification"
      ? NOTIFICATION_FIELDS
      : message.Type === "SubscriptionConfirmation" || message.Type === "UnsubscribeConfirmation"
        ? CONFIRMATION_FIELDS
        : undefined;
  if (!fields) return undefined;
  let canonical = "";
  for (const field of fields) {
    const value = message[field];
    if (value === undefined || value === null) {
      if (field === "Subject") continue;
      return undefined;
    }
    if (typeof value !== "string") return undefined;
    canonical += `${field}\n${value}\n`;
  }
  return canonical;
}

export const pemToDer = (pem: string): Uint8Array<ArrayBuffer> =>
  fromBase64(pem.replace(/-----(BEGIN|END) CERTIFICATE-----/g, "").replace(/\s+/g, ""));

/** One DER element: where its content starts and ends, and where the element itself ends. */
function element(der: Uint8Array, offset: number) {
  const tag = der[offset] ?? -1;
  let length = der[offset + 1] ?? 0;
  let start = offset + 2;
  if (length & 0x80) {
    const bytes = length & 0x7f;
    if (bytes < 1 || bytes > 4) throw new Error("Unsupported DER length");
    length = 0;
    for (let index = 0; index < bytes; index++) length = length * 256 + (der[start + index] ?? 0);
    start += bytes;
  }
  const end = start + length;
  if (end > der.length) throw new Error("Truncated DER");
  return { tag, offset, start, end };
}

/** The fields of the certificate's tbsCertificate, in order (the version [0] skipped). */
function tbsFields(der: Uint8Array) {
  const certificate = element(der, 0);
  const tbs = element(der, certificate.start);
  const fields: ReturnType<typeof element>[] = [];
  for (let offset = tbs.start; offset < tbs.end; ) {
    const field = element(der, offset);
    if (field.tag !== 0xa0) fields.push(field);
    offset = field.end;
  }
  // serialNumber, signature, issuer, validity, subject, subjectPublicKeyInfo, …
  if (fields.length < 6) throw new Error("Not an X.509 certificate");
  return fields;
}

/** The SubjectPublicKeyInfo of an X.509 certificate: what Web Crypto imports as "spki". */
export function spkiFromCertificate(der: Uint8Array): Uint8Array<ArrayBuffer> {
  const spki = tbsFields(der)[5] as ReturnType<typeof element>;
  return der.slice(spki.offset, spki.end);
}

function derTime(der: Uint8Array, field: ReturnType<typeof element>): number {
  const text = new TextDecoder().decode(der.slice(field.start, field.end));
  // UTCTime YYMMDDHHMMSSZ (years 1950-2049) or GeneralizedTime YYYYMMDDHHMMSSZ.
  const full = field.tag === 0x17 ? `${Number(text.slice(0, 2)) >= 50 ? "19" : "20"}${text}` : text;
  return Date.UTC(
    Number(full.slice(0, 4)),
    Number(full.slice(4, 6)) - 1,
    Number(full.slice(6, 8)),
    Number(full.slice(8, 10)),
    Number(full.slice(10, 12)),
    Number(full.slice(12, 14)),
  );
}

/** Whether the certificate is valid today (its validity field: notBefore, notAfter). */
function currentlyValid(der: Uint8Array): boolean {
  const validity = tbsFields(der)[3] as ReturnType<typeof element>;
  const notBefore = element(der, validity.start);
  const notAfter = element(der, notBefore.end);
  const now = Date.now();
  return now >= derTime(der, notBefore) && now <= derTime(der, notAfter);
}

const certificates = new Map<string, Uint8Array<ArrayBuffer>>();

async function publicKeyOf(url: string, fetchImpl: typeof fetch): Promise<Uint8Array<ArrayBuffer>> {
  const cached = certificates.get(url);
  if (cached) return cached;
  const response = await fetchImpl(url, { signal: AbortSignal.timeout(15_000), redirect: "error" });
  if (!response.ok) throw new Error("Certificate download failed");
  const der = pemToDer(await response.text());
  if (!currentlyValid(der)) throw new Error("Certificate is not currently valid");
  const spki = spkiFromCertificate(der);
  if (certificates.size >= CERT_CACHE_MAX) {
    const oldest = certificates.keys().next().value;
    if (oldest !== undefined) certificates.delete(oldest);
  }
  certificates.set(url, spki);
  return spki;
}

/**
 * Whether the message comes from the app's own topic and is signed by AWS. A valid signature
 * alone is not enough: anyone can create a topic and point it at the webhook. Never throws.
 */
export async function verifySnsMessage(
  message: SnsMessage,
  options: { topicArn?: string; fetch?: typeof fetch },
): Promise<boolean> {
  try {
    if (!options.topicArn || message.TopicArn !== options.topicArn) return false;
    const region = regionOfTopicArn(message.TopicArn);
    const hash = HASHES[String(message.SignatureVersion)];
    if (!region || !hash || typeof message.Signature !== "string" || !message.Signature)
      return false;
    if (!isStrictSnsUrl(message.SigningCertURL, region, { pem: true })) return false;
    const canonical = canonicalString(message);
    if (canonical === undefined) return false;
    const spki = await publicKeyOf(message.SigningCertURL, options.fetch ?? fetch);
    const key = await crypto.subtle.importKey(
      "spki",
      spki,
      { name: "RSASSA-PKCS1-v1_5", hash },
      false,
      ["verify"],
    );
    return await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      key,
      fromBase64(message.Signature),
      new TextEncoder().encode(canonical),
    );
  } catch {
    return false;
  }
}
