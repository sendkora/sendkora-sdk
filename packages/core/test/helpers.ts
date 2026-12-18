import type { OutboundMessage, ProviderError } from "../src/types.ts";

export const message = (overrides: Partial<OutboundMessage> = {}): OutboundMessage => ({
  id: "email_1",
  kind: "transactional",
  from: "Acme <hello@acme.com>",
  to: ["bob@example.com", "Alice <alice@example.com>"],
  cc: ["cc@example.com"],
  bcc: [],
  replyTo: ["reply@acme.com"],
  subject: "Hi",
  html: "<p>Hi</p>",
  text: "Hi",
  headers: {},
  attachments: [],
  tags: [],
  ...overrides,
});

type Call = { url: string; method: string; headers: Headers; body: string };

/** A fetch that answers each call in turn (the last answer repeats) and keeps what it was asked. */
export function replies(...answers: [number, unknown][]) {
  const calls: Call[] = [];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    calls.push({
      url: request.url,
      method: request.method,
      headers: request.headers,
      body: await request.text(),
    });
    const [status, body] = answers[Math.min(calls.length, answers.length) - 1] ?? [500, {}];
    return new Response(typeof body === "string" ? body : JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  }) as unknown as typeof globalThis.fetch;
  return { fetch, calls, sent: (index = 0) => JSON.parse(calls[index]?.body ?? "null") };
}

export const rejection = (promise: Promise<unknown>) =>
  promise.then(
    () => {
      throw new Error("expected a failure");
    },
    (error: ProviderError) => ({
      code: error.code,
      temporary: error.temporary,
      message: error.message,
    }),
  );
