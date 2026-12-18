import { createSign } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const fixtures = join(import.meta.dir, "fixtures");
export const CERT_PEM = readFileSync(join(fixtures, "sns-cert.pem"), "utf8");
const KEY_PEM = readFileSync(join(fixtures, "sns-key.pem"), "utf8");

export const REGION = "eu-north-1";
export const TOPIC = "arn:aws:sns:eu-north-1:123456789012:sendkora-events";
export const CERT_URL = `https://sns.${REGION}.amazonaws.com/SimpleNotificationService-0123abcd.pem`;

const NOTIFICATION = ["Message", "MessageId", "Subject", "Timestamp", "TopicArn", "Type"];
const CONFIRMATION = [
  "Message",
  "MessageId",
  "SubscribeURL",
  "Timestamp",
  "Token",
  "TopicArn",
  "Type",
];

/** An SNS message signed the way AWS documents it, with the test certificate's key. */
export function signedSns(fields: Record<string, string>, version: "1" | "2" = "2") {
  const message: Record<string, string> = {
    MessageId: crypto.randomUUID(),
    Timestamp: "2026-12-18T10:00:00.000Z",
    TopicArn: TOPIC,
    SignatureVersion: version,
    SigningCertURL: CERT_URL,
    ...fields,
  };
  const order = message.Type === "Notification" ? NOTIFICATION : CONFIRMATION;
  const canonical = order
    .filter((field) => message[field] !== undefined)
    .map((field) => `${field}\n${message[field]}\n`)
    .join("");
  message.Signature = createSign(version === "1" ? "RSA-SHA1" : "RSA-SHA256")
    .update(canonical, "utf8")
    .sign(KEY_PEM, "base64");
  return message;
}

/** Serves the test certificate at its SNS address and keeps every URL asked. */
export function snsFetch() {
  const urls: string[] = [];
  const fetch = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    urls.push(url);
    if (url.endsWith(".pem")) return new Response(CERT_PEM);
    return new Response("<ConfirmSubscriptionResponse/>");
  }) as typeof globalThis.fetch;
  return { fetch, urls };
}
