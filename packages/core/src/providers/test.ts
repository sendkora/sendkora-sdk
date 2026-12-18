/*
 * A provider that never leaves the process: for an app's own tests (failover, webhooks).
 * It keeps what it receives in `sent` and can be told to fail.
 */
import type {
  Capabilities,
  DomainSupport,
  EmailKind,
  NormalizedEvent,
  OutboundMessage,
  Provider,
  ProviderError,
} from "../types.ts";
import { safeEqual } from "../util.ts";

export type TestProviderOptions = {
  name?: string;
  kinds?: EmailKind[];
  capabilities?: Partial<Capabilities>;
  /** Only to check that errors never show it. */
  apiKey?: string;
  /** Webhooks must carry `authorization: Bearer <webhookSecret>`. */
  webhookSecret?: string;
  /** Return an error to make this try fail; `attempt` counts from 1 for each message. */
  fail?: (message: OutboundMessage, attempt: number) => ProviderError | undefined;
  domains?: DomainSupport;
};

export type TestProvider = Provider & { sent: OutboundMessage[] };

export function testProvider(options: TestProviderOptions = {}): TestProvider {
  const sent: OutboundMessage[] = [];
  const tries = new Map<string, number>();
  const secret = options.webhookSecret;
  return {
    name: options.name ?? "test",
    kinds: options.kinds ?? ["transactional", "marketing"],
    capabilities: {
      attachments: true,
      inlineImages: true,
      customHeaders: true,
      multipleReplyTo: true,
      maxRecipients: 50,
      ...options.capabilities,
    },
    secrets: [options.apiKey ?? "", secret ?? ""],
    sent,
    ...(options.domains ? { domains: options.domains } : {}),
    async send(message) {
      const attempt = (tries.get(message.id) ?? 0) + 1;
      tries.set(message.id, attempt);
      const error = options.fail?.(message, attempt);
      if (error) throw error;
      sent.push(message);
      return { providerMessageId: `test-${message.id}-${attempt}` };
    },
    verifyWebhook: (headers) =>
      secret !== undefined && safeEqual(headers.get("authorization") ?? "", `Bearer ${secret}`),
    parseWebhook(body) {
      const events = JSON.parse(body) as (Omit<NormalizedEvent, "provider" | "occurredAt"> & {
        occurredAt: string;
      })[];
      return events.map((event) => ({ ...event, occurredAt: new Date(event.occurredAt) }));
    },
  };
}
