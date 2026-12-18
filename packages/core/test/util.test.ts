import { describe, expect, test } from "bun:test";
import { createHash, createHmac } from "node:crypto";
import { ProviderError } from "../src/types.ts";
import {
  bareAddress,
  fromBase64,
  hmacHex,
  httpError,
  networkError,
  parseMailbox,
  redactSecrets,
  safeEqual,
  sanitizeHeaders,
  sha256Hex,
  toBase64,
} from "../src/util.ts";

describe("sanitizeHeaders", () => {
  test("drops reserved headers, injections and duplicates", () => {
    expect(
      sanitizeHeaders({
        Bcc: "x@y.io",
        "X-SES-Tenant": "t",
        "X-Sendkora-Route": "a",
        "X-Bad": "a\r\nBcc: x@y.io",
        "X-Campaign": "spring",
        "x-campaign": "again",
      }),
    ).toEqual({ "X-Campaign": "spring" });
  });
});

describe("mailboxes", () => {
  test("reads a name and an address", () => {
    expect(parseMailbox('"Ada L." <ada@x.io>')).toEqual({ address: "ada@x.io", name: "Ada L." });
    expect(parseMailbox(" ada@x.io ")).toEqual({ address: "ada@x.io" });
    expect(bareAddress("Ada <Ada@X.io>")).toBe("ada@x.io");
  });
});

describe("base64 without Buffer", () => {
  test("encodes large inputs and round-trips bytes", () => {
    expect(toBase64(new Uint8Array(100_000).fill(65))).toBe(`${"QUFB".repeat(33_333)}QQ==`);
    const bytes = new Uint8Array([0, 1, 2, 250, 255]);
    expect(fromBase64(toBase64(bytes))).toEqual(bytes);
  });
});

describe("secrets", () => {
  test("compares in constant time", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
  });

  test("masks every secret, the longest first", () => {
    expect(redactSecrets("key sk_123 failed", ["sk_123", ""])).toBe("key [redacted] failed");
    expect(redactSecrets("ab abc", ["ab", "abc"])).toBe("[redacted] [redacted]");
  });

  test("hashes with Web Crypto like node:crypto", async () => {
    expect(await hmacHex("secret", "body")).toBe(
      createHmac("sha256", "secret").update("body").digest("hex"),
    );
    expect(await sha256Hex("body")).toBe(createHash("sha256").update("body").digest("hex"));
  });
});

describe("provider errors", () => {
  test("sorts HTTP failures into temporary and permanent", () => {
    expect(httpError("zeptomail", 429, "slow down")).toMatchObject({
      code: "zeptomail_unavailable",
      temporary: true,
    });
    expect(httpError("zeptomail", 401, "bad key")).toMatchObject({
      code: "zeptomail_auth_failed",
      temporary: false,
    });
    expect(httpError("zeptomail", 422, "bad")).toMatchObject({ temporary: false });
    expect(httpError("zeptomail", 503, "down")).toBeInstanceOf(ProviderError);
  });

  test("network errors are temporary and never carry a key", () => {
    const error = networkError("emailit", new Error("fetch https://x?key=sk_1 failed"), ["sk_1"]);
    expect(error.temporary).toBe(true);
    expect(error.message).not.toContain("sk_1");
  });
});
