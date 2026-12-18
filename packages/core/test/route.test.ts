import { describe, expect, test } from "bun:test";
import { deliver, missingCapability, nextStep } from "../src/route.ts";
import {
  type Capabilities,
  defineProvider,
  type EmailKind,
  type OutboundMessage,
  type Provider,
  ProviderError,
} from "../src/types.ts";

const caps: Capabilities = {
  attachments: true,
  inlineImages: true,
  customHeaders: true,
  multipleReplyTo: true,
  maxRecipients: 50,
};

const message: OutboundMessage = {
  id: "e1",
  kind: "transactional",
  from: "a@x.io",
  to: ["b@y.io"],
  cc: [],
  bcc: [],
  replyTo: [],
  subject: "S",
  text: "T",
  headers: {},
  attachments: [],
  tags: [],
};

/** A provider that answers with the given outcomes, one per call, then succeeds. */
function scripted(
  name: string,
  outcomes: ("temporary" | "permanent")[] = [],
  options: { kinds?: EmailKind[]; capabilities?: Partial<Capabilities> } = {},
) {
  const calls: string[] = [];
  const provider = defineProvider({
    name,
    kinds: options.kinds ?? ["transactional", "marketing"],
    capabilities: { ...caps, ...options.capabilities },
    async send(sent: OutboundMessage) {
      calls.push(sent.id);
      const outcome = outcomes[calls.length - 1];
      if (outcome) throw new ProviderError(`${name}_${outcome}`, outcome, outcome === "temporary");
      return { providerMessageId: `${name}-${calls.length}` };
    },
  });
  return { provider, calls };
}

const mapOf = (...providers: Provider[]) => new Map(providers.map((p) => [p.name, p]));

describe("nextStep", () => {
  test("retries a temporary error after its delay, skips a permanent one", () => {
    expect(nextStep(["a", "b"], [], [30])).toEqual({ provider: "a", delaySeconds: 0 });
    expect(nextStep(["a", "b"], [{ provider: "a", outcome: "temporary" }], [30])).toEqual({
      provider: "a",
      delaySeconds: 30,
    });
    expect(nextStep(["a", "b"], [{ provider: "a", outcome: "permanent" }], [30])).toEqual({
      provider: "b",
      delaySeconds: 0,
    });
    expect(nextStep(["a"], [{ provider: "a", outcome: "temporary" }], [])).toBeNull();
  });
});

describe("missingCapability", () => {
  test("names what the provider cannot send", () => {
    const { provider } = scripted("a", [], { capabilities: { maxRecipients: 1 } });
    expect(missingCapability(provider, { ...message, cc: ["c@y.io"] })).toContain("1 recipient");
    expect(missingCapability(provider, message)).toBeNull();
  });
});

describe("deliver", () => {
  test("retries the same provider after a temporary error", async () => {
    const a = scripted("a", ["temporary"]);
    const result = await deliver(mapOf(a.provider), ["a"], message, [0]);
    expect(result).toMatchObject({ ok: true, provider: "a", attempts: 2 });
  });

  test("goes on to the next provider after a permanent error", async () => {
    const a = scripted("a", ["permanent"]);
    const b = scripted("b");
    const result = await deliver(mapOf(a.provider, b.provider), ["a", "b"], message, [0]);
    expect(result).toMatchObject({ ok: true, provider: "b", attempts: 2 });
    expect(a.calls).toHaveLength(1);
  });

  test("skips a provider that cannot send the message or its kind", async () => {
    const noFiles = scripted("a", [], { capabilities: { attachments: false } });
    const transactionalOnly = scripted("b", [], { kinds: ["transactional"] });
    const c = scripted("c");
    const withFile = {
      ...message,
      kind: "marketing" as const,
      attachments: [{ filename: "f", content: new Uint8Array([1]) }],
    };
    const providers = mapOf(noFiles.provider, transactionalOnly.provider, c.provider);
    const result = await deliver(providers, ["a", "b", "c"], withFile, [0]);
    expect(result).toMatchObject({ ok: true, provider: "c", attempts: 1 });
    expect(noFiles.calls).toHaveLength(0);
    expect(transactionalOnly.calls).toHaveLength(0);
  });

  test("an empty route sends nothing", async () => {
    expect(await deliver(new Map(), [], message, [0])).toMatchObject({
      ok: false,
      reason: "no_provider",
      attempts: 0,
    });
  });

  test("gives up with the last error once every provider failed", async () => {
    const a = scripted("a", ["temporary", "temporary"]);
    const b = scripted("b", ["permanent"]);
    const result = await deliver(mapOf(a.provider, b.provider), ["a", "b"], message, [0]);
    expect(result).toMatchObject({ ok: false, reason: "failed", attempts: 3 });
    if (!result.ok) expect(result.error?.code).toBe("b_permanent");
  });

  test("treats an unexpected exception as temporary", async () => {
    let calls = 0;
    const flaky = defineProvider({
      name: "flaky",
      kinds: ["transactional"],
      capabilities: caps,
      async send() {
        calls++;
        if (calls === 1) throw new TypeError("socket hang up");
        return { providerMessageId: "ok" };
      },
    });
    expect(await deliver(mapOf(flaky), ["flaky"], message, [0])).toMatchObject({ ok: true });
  });
});
