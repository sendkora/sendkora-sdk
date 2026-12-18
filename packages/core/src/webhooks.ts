import type { Store } from "./store.ts";
import type { NormalizedEvent, Provider } from "./types.ts";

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
 */
export function createWebhookHandler(
  providers: Map<string, Provider>,
  store: Store | undefined,
  onEvent: EventCallback | undefined,
) {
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
    if (!verified) return json(401, { error: "Invalid webhook signature." });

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
        if (store) {
          const applied = await store.applyEvent(event);
          if (applied.duplicate) continue;
          if (event.type === "bounced" || event.type === "complained") {
            const tenant = applied.email?.tenant ?? event.tenant;
            await store.suppress({
              address: event.recipient,
              ...(tenant ? { tenant } : {}),
              reason: event.type,
            });
          }
        }
        await onEvent?.(event);
      }
    } catch {
      // No detail: the body would reach the provider's logs. The provider retries later.
      return json(500, { error: "The event could not be recorded." });
    }
    return json(200, { received: events.length });
  };
}
