import { describe, expect, test } from "bun:test";
import {
  isStrictSnsUrl,
  pemToDer,
  spkiFromCertificate,
  verifySnsMessage,
} from "../src/providers/sns.ts";
import { CERT_PEM, CERT_URL, REGION, signedSns, snsFetch, TOPIC } from "./sns-fixture.ts";

const notification = () => signedSns({ Type: "Notification", Message: '{"eventType":"Delivery"}' });

describe("SNS signatures", () => {
  test("reads the public key out of an X.509 certificate", async () => {
    const spki = spkiFromCertificate(pemToDer(CERT_PEM));
    const key = await crypto.subtle.importKey(
      "spki",
      spki,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
    expect(key.type).toBe("public");
  });

  test("accepts a message signed by the topic's certificate, v1 and v2", async () => {
    const { fetch } = snsFetch();
    expect(await verifySnsMessage(notification(), { topicArn: TOPIC, fetch })).toBe(true);
    const v1 = signedSns({ Type: "Notification", Message: "{}" }, "1");
    expect(await verifySnsMessage(v1, { topicArn: TOPIC, fetch })).toBe(true);
  });

  test("refuses a valid message from another topic", async () => {
    const { fetch } = snsFetch();
    const other = signedSns({
      Type: "Notification",
      Message: "{}",
      TopicArn: "arn:aws:sns:eu-north-1:999999999999:attacker",
    });
    expect(await verifySnsMessage(other, { topicArn: TOPIC, fetch })).toBe(false);
  });

  test("refuses a tampered message, a foreign certificate host and an unknown version", async () => {
    const { fetch, urls } = snsFetch();
    const tampered = { ...notification(), Message: '{"eventType":"Bounce"}' };
    expect(await verifySnsMessage(tampered, { topicArn: TOPIC, fetch })).toBe(false);
    const foreign = signedSns({
      Type: "Notification",
      Message: "{}",
      SigningCertURL: "https://sns.evil.com/SimpleNotificationService-1.pem",
    });
    expect(await verifySnsMessage(foreign, { topicArn: TOPIC, fetch })).toBe(false);
    expect(urls.some((url) => url.includes("evil"))).toBe(false);
    expect(
      await verifySnsMessage(
        { ...notification(), SignatureVersion: "3" },
        { topicArn: TOPIC, fetch },
      ),
    ).toBe(false);
  });

  test("checks SNS addresses strictly", () => {
    expect(isStrictSnsUrl(CERT_URL, REGION, { pem: true })).toBe(true);
    expect(isStrictSnsUrl("https://sns.eu-north-1.amazonaws.com.evil.com/a.pem", REGION)).toBe(
      false,
    );
    expect(isStrictSnsUrl("http://sns.eu-north-1.amazonaws.com/a.pem", REGION)).toBe(false);
    expect(isStrictSnsUrl("https://user@sns.eu-north-1.amazonaws.com/a.pem", REGION)).toBe(false);
    expect(isStrictSnsUrl("https://sns.us-east-1.amazonaws.com/a.pem", REGION)).toBe(false);
  });
});
