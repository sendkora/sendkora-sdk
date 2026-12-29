import type { Store } from "./store.ts";
import type { NormalizedEvent, Provider } from "./types.ts";
import { redactSecrets } from "./util.ts";

export type EventCallback = (event: NormalizedEvent) => void | Promise<void>;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** The provider a webhook is for: `/webhooks/<name>` in the path, else `?provider=<name>`. */
function providerName(url: URL): string | undefined {
  const match = /\/webhooks\/([^/]+)\/?$/.exec(url.pathname);
  return match?.[1]
    ? decodeURIComponent(match[1])
    : (url.searchParams.get("provider") ?? undefined);
}

/**
 * Takes a provider's webhook as a standard Request: checks its signature, records each event
 * once, suppresses addresses that bounced or complained, and tells the app.
 *
 * An `unsubscribed` event turns off the email's category when the app declared it optional.
 *
 * `onEvent` runs once per new event. If it throws, the error is logged and the webhook still
 * answers 200: a retry would only bring a duplicate, which `onEvent` never sees.
 */
export function createWebhookHandler(
  providers: Map<string, Provider>,
  store: Store | undefined,
  onEvent: EventCallback | undefined,
  logger: { warn(message: string): void },
  secrets: string[],
  /** Whether a category can be turned off (declared in `preferences` and not required). */
  optional: (category: string) => boolean = () => false,
) {
  const warn = (what: string, error: unknown) =>
    logger.warn(
      `Sendkora ${what}: ${redactSecrets(error instanceof Error ? error.message : String(error), secrets)}`,
    );

  return async function handle(request: Request): Promise<Response> {
    const name = providerName(new URL(request.url));
    const provider = name ? providers.get(name) : undefined;
    if (!provider?.verifyWebhook || !provider.parseWebhook)
      return json(404, { error: "No provider with webhooks at this address." });
    if (request.method !== "POST") return json(405, { error: "Webhooks are sent with POST." });

    const body = await request.text();
    let verified = false;
    try {
      verified = await provider.verifyWebhook(request.headers, body);
    } catch {
      verified = false;
    }
    if (!verified) {
      if (!provider.isWebhookProbe?.(request.headers))
        return json(401, { error: "Invalid webhook signature." });
      logger.warn(
        `Sendkora ignored an unsigned ${provider.name} webhook. That is normal when you verify the address in its console; if it goes on, set the key there: its events are not recorded.`,
      );
      return json(200, { received: 0 });
    }

    let events: NormalizedEvent[];
    try {
      events = (await provider.parseWebhook(body)).map((event) => ({
        ...event,
        provider: provider.name,
      }));
    } catch {
      return json(400, { error: "Unreadable webhook body." });
    }

    try {
      for (const event of events) {
        let fresh = true;
        if (store) {
          const applied = await store.applyEvent(event);
          fresh = !applied.duplicate;
          // Also on a duplicate: the retry of a webhook whose suppression failed the first time.
          if (event.type === "bounced" || event.type === "complained") {
            const tenant = applied.email?.tenant ?? event.tenant;
            await store.suppress({
              address: event.recipient,
              ...(tenant ? { tenant } : {}),
              reason: event.type,
            });
          }
          const category = applied.email?.category;
          // Not on a retry: it would undo a resubscribe made since the first delivery.
          if (fresh && event.type === "unsubscribed" && category && optional(category)) {
            const tenant = applied.email?.tenant;
            await store.setPreference({
              address: event.recipient,
              ...(tenant ? { tenant } : {}),
              category,
              subscribed: false,
            });
          }
        }
        if (!fresh || !onEvent) continue;
        try {
          await onEvent(event);
        } catch (error) {
          warn("onEvent failed", error);
        }
      }
    } catch (error) {
      warn("could not record a webhook event", error);
      // No detail in the answer: it would reach the provider's logs. The provider retries later.
      return json(500, { error: "The event could not be recorded." });
    }
    return json(200, { received: events.length });
  };
}
