import type { OutboundMessage, Provider, SendResult } from "./types.ts";
import { ProviderError } from "./types.ts";
import { bareContentId } from "./util.ts";

/** Why a provider cannot send this message, or null when it can. */
export function missingCapability(provider: Provider, message: OutboundMessage): string | null {
  const caps = provider.capabilities;
  const recipients = message.to.length + message.cc.length + message.bcc.length;
  if (recipients > caps.maxRecipients)
    return `An email cannot have more than ${caps.maxRecipients} recipient${caps.maxRecipients > 1 ? "s" : ""} at ${provider.name}.`;
  const inline = message.attachments.filter((file) => bareContentId(file.contentId ?? ""));
  if (inline.length && !caps.inlineImages) return `${provider.name} cannot send inline images.`;
  if (message.attachments.length > inline.length && !caps.attachments)
    return `${provider.name} cannot send attachments.`;
  if (Object.keys(message.headers).length && !caps.customHeaders)
    return `${provider.name} cannot send custom headers.`;
  if (message.replyTo.length > 1 && !caps.multipleReplyTo)
    return `${provider.name} accepts only one reply-to address.`;
  return null;
}

export type AttemptOutcome = "sent" | "temporary" | "permanent";
export type PastAttempt = { provider: string; outcome: AttemptOutcome };
export type NextStep = { provider: string; delaySeconds: number } | null;

/**
 * Where the next try goes, from the tries already made: the first provider of the route that
 * has not failed for good and has tries left (one, plus one per delay). A temporary error
 * waits the next delay; a permanent one goes on to the next provider at once. Null: give up.
 */
export function nextStep(route: string[], attempts: PastAttempt[], delays: number[]): NextStep {
  for (const provider of route) {
    const tries = attempts.filter((attempt) => attempt.provider === provider);
    if (tries.some((attempt) => attempt.outcome === "permanent")) continue;
    if (tries.length > delays.length) continue;
    return { provider, delaySeconds: tries.length === 0 ? 0 : (delays[tries.length - 1] ?? 0) };
  }
  return null;
}

/** The providers of a route that accept this kind of email and can send this message. */
export const ableRoute = (
  providers: Map<string, Provider>,
  route: string[],
  message: OutboundMessage,
) =>
  route.filter((name) => {
    const provider = providers.get(name);
    return (
      provider !== undefined &&
      provider.kinds.includes(message.kind) &&
      missingCapability(provider, message) === null
    );
  });

export type Delivery =
  | { ok: true; provider: string; result: SendResult; attempts: number }
  | {
      ok: false;
      reason: "no_provider" | "failed";
      error?: ProviderError;
      attempts: number;
      /** A provider was only down: the same route may work later. */
      temporary?: boolean;
    };

export const sleep = (seconds: number) =>
  seconds > 0 ? new Promise((resolve) => setTimeout(resolve, seconds * 1000)) : Promise.resolve();

/** Sends now, with short in-memory retries: `delays` in seconds between tries at one provider. */
export async function deliver(
  providers: Map<string, Provider>,
  route: string[],
  message: OutboundMessage,
  delays: number[],
): Promise<Delivery> {
  const able = ableRoute(providers, route, message);
  if (able.length === 0) return { ok: false, reason: "no_provider", attempts: 0 };
  const attempts: PastAttempt[] = [];
  let lastError: ProviderError | undefined;
  for (let step = nextStep(able, attempts, delays); step; step = nextStep(able, attempts, delays)) {
    await sleep(step.delaySeconds);
    try {
      const result = await (providers.get(step.provider) as Provider).send(message);
      return { ok: true, provider: step.provider, result, attempts: attempts.length + 1 };
    } catch (error) {
      // An exception that is not a ProviderError (a bug, a dropped socket) may pass on retry.
      lastError =
        error instanceof ProviderError
          ? error
          : new ProviderError(
              `${step.provider}_unavailable`,
              String((error as Error)?.message ?? error),
              true,
            );
      attempts.push({
        provider: step.provider,
        outcome: lastError.temporary ? "temporary" : "permanent",
      });
    }
  }
  return {
    ok: false,
    reason: "failed",
    error: lastError,
    attempts: attempts.length,
    temporary: attempts.some((attempt) => attempt.outcome === "temporary"),
  };
}
