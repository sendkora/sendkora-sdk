import { describe, expect, test } from "bun:test";
import { type SendInput, toOutbound } from "../src/message.ts";

const valid: SendInput = {
  from: "Kauriks <no-reply@kauriks.com>",
  to: "awa@example.com",
  subject: "Code",
  text: "482913",
};

const errorOf = (input: Partial<SendInput>) => {
  const result = toOutbound({ ...valid, ...input } as SendInput, "id_1");
  return "error" in result ? result.error : null;
};

describe("toOutbound", () => {
  test("normalizes a valid email", () => {
    const result = toOutbound(
      {
        ...valid,
        cc: ["Ada <ada@example.com>"],
        replyTo: "help@kauriks.com",
        headers: { "X-Campaign": "spring", Bcc: "spy@evil.com" },
        attachments: [
          { filename: "a.txt", content: "aGk=" },
          {
            filename: "b.bin",
            content: new Uint8Array([1, 2]),
            contentType: "application/octet-stream",
          },
        ],
        tags: [{ name: "flow", value: "signup" }],
        tenant: "acme",
      },
      "id_1",
    );
    if ("error" in result) throw new Error(result.error.message);
    expect(result.message).toMatchObject({
      id: "id_1",
      kind: "transactional",
      to: ["awa@example.com"],
      cc: ["Ada <ada@example.com>"],
      bcc: [],
      replyTo: ["help@kauriks.com"],
      headers: { "X-Campaign": "spring" },
      tags: [{ name: "flow", value: "signup" }],
      tenant: "acme",
    });
    expect(result.message.attachments[0]?.content).toEqual(new TextEncoder().encode("hi"));
    expect(result.message.attachments[1]?.contentType).toBe("application/octet-stream");
  });

  test("requires from, to, subject and a body", () => {
    expect(errorOf({ from: "" })?.message).toContain("`from`");
    expect(errorOf({ to: [] })?.message).toContain("`to`");
    expect(errorOf({ subject: undefined })?.message).toContain("`subject`");
    expect(errorOf({ text: undefined })?.message).toContain("`html`");
    expect(errorOf({ to: "not-an-address" })).toMatchObject({
      name: "validation_error",
      statusCode: 422,
    });
  });

  test("refuses lists, groups and line breaks in addresses", () => {
    expect(errorOf({ to: "a@x.io, b@y.io" })).not.toBeNull();
    expect(errorOf({ from: "x@y.io\r\nBcc: z@w.io" })).not.toBeNull();
    expect(errorOf({ subject: "Hi\nBcc: z@w.io" })).not.toBeNull();
  });

  test("caps recipients at 50", () => {
    const many = Array.from({ length: 51 }, (_, index) => `u${index}@example.com`);
    expect(errorOf({ to: many })?.message).toContain("50");
  });

  test("sends marketing to one person at a time", () => {
    expect(errorOf({ kind: "marketing", to: ["a@x.io", "b@x.io"] })?.message).toContain(
      "marketing",
    );
    expect(errorOf({ kind: "marketing", to: "a@x.io" })).toBeNull();
  });

  test("checks tags and attachments", () => {
    expect(errorOf({ tags: [{ name: "a b", value: "x" }] })).not.toBeNull();
    expect(errorOf({ attachments: [{ filename: "a", content: "%%%" }] })?.message).toContain(
      "base64",
    );
    expect(errorOf({ attachments: [{ filename: "", content: "aGk=" }] })?.message).toContain(
      "filename",
    );
    expect(errorOf({ headers: { "Bad Name": "x" } })).not.toBeNull();
  });
});

describe("toOutbound with what JavaScript callers pass", () => {
  test("a wrong shape is a validation error, not an exception", () => {
    for (const input of [
      { tags: { name: "flow", value: "x" } },
      { attachments: { filename: "a", content: "aGk=" } },
      { headers: "X-A: 1" },
      { tags: [null] },
      { attachments: [null] },
    ])
      expect(errorOf(input as unknown as Partial<SendInput>)?.name).toBe("validation_error");
    expect(errorOf(null as unknown as Partial<SendInput>)).toBeNull();
    const nothing = toOutbound(null as unknown as SendInput, "id");
    expect("error" in nothing && nothing.error.name).toBe("validation_error");
  });
});
