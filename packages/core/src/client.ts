import { addDomain, type DomainSetup, verifyDomain } from "./domains.ts";
import { type SendError, type SendInput, toOutbound } from "./message.ts";
import {
  createPreferences,
  isSubscribed,
  type PreferenceCategory,
  type PreferencesOptions,
  preferencesProblem,
} from "./preferences.ts";
import { MAILPIT_URL, MailpitUnavailable, mailpitTransport } from "./providers/mailpit.ts";
import { ableRoute, deliver } from "./route.ts";
import type { Store, StoredRecipient } from "./store.ts";
import type { EmailKind, OutboundMessage, Provider } from "./types.ts";
import { bareAddress, redactSecrets } from "./util.ts";
import { createWebhookHandler, type EventCallback } from "./webhooks.ts";

export type Mode = "production" | "development" | "test";
const MODES: readonly string[] = ["production", "development", "test"];

export type RouteConfig = {
  /** Provider names, in the order they are tried. */
  providers: string[];
  /** New tries at the same provider after a temporary error; 2 by default. */
  retries?: number;
};

export type SendkoraOptions = {
  /** Where emails go; read from NODE_ENV when left out. */
  mode?: Mode;
  providers?: Provider[];
  routes?: Partial<Record<EmailKind, RouteConfig>>;
  /** Seconds before each new try at a provider; [1, 2, 4] by default. */
  retryDelays?: number[];
  /** Where the log, suppressions and idempotency keys live; without it, nothing is recorded. */
  store?: Store;
  /** Development mode: where Mailpit's web interface answers (http://localhost:8025 by default). */
  mailpit?: { url?: string; fetch?: typeof fetch };
  /** Called once for each new webhook event (each event when there is no store). */
  onEvent?: EventCallback;
  /** console by default. */
  logger?: { warn(message: string): void };
  /** Notification categories and the unsubscribe page; needs a `store`. */
  preferences?: PreferencesOptions;
};

export type SkippedRecipient = {
  address: string;
  /** `no_recipient`: a cc or bcc left out because nobody remained in `to`. */
  reason: "suppressed" | "preference" | "no_recipient";
};

export type SendData = {
  id: string;
  status: "sent" | "skipped";
  /** The provider that accepted the email (production). */
  provider?: string;
  skipped: SkippedRecipient[];
};

export type SendResponse = { data: SendData; error: null } | { data: null; error: SendError };

/** An email kept by test mode, with the route it would have taken. */
export type OutboxEntry = OutboundMessage & { route: string[] };

/** A configuration Sendkora cannot run with: thrown by createSendkora, at startup. */
export class SendkoraConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SendkoraConfigError";
  }
}

const fail = (message: string): never => {
  throw new SendkoraConfigError(message);
};

function resolveMode(option: Mode | undefined): Mode {
  if (option !== undefined)
    return MODES.includes(option) ? option : fail(`Unknown mode "${option}".`);
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process
    ?.env?.NODE_ENV;
  if (env === undefined || env === "")
    fail(
      'Set `mode` ("production", "development" or "test") or NODE_ENV: Sendkora never guesses whether to send real emails.',
    );
  if (!MODES.includes(env as string))
    fail(`NODE_ENV is "${env}": set \`mode\` to "production", "development" or "test".`);
  return env as Mode;
}

const errorOf = (name: SendError["name"], statusCode: number, message: string): SendResponse => ({
  data: null,
  error: { name, message, statusCode },
});

type Render = (node: unknown, options?: { plainText?: boolean }) => Promise<string>;

// React Email 6 ships everything in `react-email`; older apps still have `@react-email/render`.
async function loadRender(): Promise<Render | null> {
  for (const load of [() => import("@react-email/render"), () => import("react-email")]) {
    try {
      const { render } = (await load()) as unknown as { render?: Render };
      if (render) return render;
    } catch {}
  }
  return null;
}

/** Internal: tests swap the loader; not exported from the package. */
export const renderLoader = { load: loadRender };

async function renderReact(element: unknown): Promise<{ html: string; text: string } | null> {
  const render = await renderLoader.load();
  if (!render) return null;
  return { html: await render(element), text: await render(element, { plainText: true }) };
}

export function createSendkora(options: SendkoraOptions) {
  const mode = resolveMode(options.mode);
  const providers = new Map<string, Provider>();
  for (const provider of options.providers ?? []) {
    if (providers.has(provider.name))
      fail(`Two providers are named "${provider.name}": give one of them another \`name\`.`);
    providers.set(provider.name, provider);
  }
  const delays = options.retryDelays ?? [1, 2, 4];
  const routes = new Map<EmailKind, { providers: string[]; delays: number[] }>();
  for (const [kind, route] of Object.entries(options.routes ?? {}) as [EmailKind, RouteConfig][]) {
    for (const name of route.providers) {
      const provider =
        providers.get(name) ??
        fail(`The ${kind} route names "${name}", which is not in \`providers\`.`);
      if (!provider.kinds.includes(kind))
        fail(`"${name}" cannot send ${kind} emails: remove it from the ${kind} route.`);
    }
    const retries = Math.max(0, Math.min(route.retries ?? 2, delays.length));
    routes.set(kind, { providers: route.providers, delays: delays.slice(0, retries) });
  }
  const secrets = [...providers.values()].flatMap((provider) => provider.secrets ?? []);
  const outbox: OutboxEntry[] = [];
  const mailpit = mailpitTransport(options.mailpit?.url ?? MAILPIT_URL, options.mailpit?.fetch);
  const store = options.store;
  const logger = options.logger ?? console;
  if (!store && mode === "production")
    logger.warn(
      "Sendkora runs without a store: bounced addresses are not suppressed, idempotency keys and duplicate webhooks are not detected. Pass `store` (for example prismaStore) to keep them.",
    );
  if (options.preferences) {
    if (!store) fail("`preferences` needs a `store`: the choices of each person are kept there.");
    const problem = preferencesProblem(options.preferences, mode === "production");
    if (problem) fail(problem);
  } else if (routes.has("marketing") && mode === "production")
    logger.warn(
      "Marketing emails go out without an unsubscribe link: set `preferences` so mail apps show one-click unsubscribe.",
    );
  const preferences =
    options.preferences && store ? createPreferences(options.preferences, store) : undefined;

  async function send(input: SendInput): Promise<SendResponse> {
    try {
      return await attempt(input);
    } catch (error) {
      // A store outage or a render error: still `{ data, error }`, never a rejected promise.
      const reason = error instanceof Error ? error.message : String(error);
      return errorOf(
        "internal_error",
        500,
        `Sendkora could not send this email: ${redactSecrets(reason, secrets)}`,
      );
    }
  }

  async function attempt(input: SendInput): Promise<SendResponse> {
    let prepared = input;
    if (input?.react !== undefined) {
      const rendered = await renderReact(input.react);
      if (!rendered)
        return errorOf(
          "missing_dependency",
          500,
          "Install react-email (or @react-email/render) to send `react` emails.",
        );
      prepared = { ...input, html: input.html ?? rendered.html, text: input.text ?? rendered.text };
    }
    let category: PreferenceCategory | undefined;
    if (preferences && input?.category !== undefined) {
      category = preferences.category(input.category);
      if (!category)
        return errorOf(
          "validation_error",
          422,
          `Unknown category "${input.category}": declare it in \`preferences.categories\`.`,
        );
      prepared = { ...prepared, kind: prepared.kind ?? category.kind };
    }
    const read = toOutbound(prepared, crypto.randomUUID());
    if ("error" in read) return { data: null, error: read.error };
    const message = read.message;
    const { tenant } = message;
    if (category && category.kind !== message.kind)
      return errorOf(
        "validation_error",
        422,
        `The category "${category.id}" is for ${category.kind} emails.`,
      );
    if (preferences && message.kind === "marketing" && !category)
      return errorOf(
        "validation_error",
        422,
        "A marketing email needs a `category` declared in `preferences`: its unsubscribe link is for that category.",
      );

    if (store && input.idempotencyKey) {
      const earlier = await store.findIdempotent(input.idempotencyKey, tenant);
      // A failed first try is sent again: that is what a caller retrying with the key wants.
      if (earlier && earlier.status !== "failed")
        return {
          data: {
            id: earlier.id,
            status: earlier.status,
            ...(earlier.provider ? { provider: earlier.provider } : {}),
            skipped: earlier.recipients
              .filter((each) => each.status === "skipped")
              .map((each) => ({
                address: each.address,
                reason:
                  each.reason === "no_recipient" || each.reason === "preference"
                    ? each.reason
                    : ("suppressed" as const),
              })),
          },
          error: null,
        };
    }

    const all = [
      ...message.to.map((value) => ({ value, type: "to" as const })),
      ...message.cc.map((value) => ({ value, type: "cc" as const })),
      ...message.bcc.map((value) => ({ value, type: "bcc" as const })),
    ].map((each) => ({ ...each, address: bareAddress(each.value) }));
    const unique = [...new Set(all.map((each) => each.address))];
    // Why an address does not receive this email: suppressed first, then its preference.
    const blocked = new Map<string, "suppressed" | "preference">(
      (store ? await store.suppressed(unique, tenant) : []).map((address) => [
        address,
        "suppressed",
      ]),
    );
    if (store && category && !category.required) {
      const open = unique.filter((address) => !blocked.has(address));
      const rows = await store.preferences({
        addresses: open,
        category: category.id,
        ...(tenant ? { tenant } : {}),
      });
      for (const address of open)
        if (!isSubscribed(rows, address, category, tenant)) blocked.set(address, "preference");
    }
    const addresses = (keep: (address: string) => boolean) => [
      ...new Set(all.map((each) => each.address).filter(keep)),
    ];
    const keep = (type: "to" | "cc" | "bcc") =>
      all
        .filter((each) => each.type === type && !blocked.has(each.address))
        .map((each) => each.value);
    const outbound = { ...message, to: keep("to"), cc: keep("cc"), bcc: keep("bcc") };
    if (preferences && category && message.kind === "marketing" && outbound.to[0]) {
      const link = await preferences.url({
        address: bareAddress(outbound.to[0]),
        category: category.id,
        ...(tenant ? { tenant } : {}),
      });
      outbound.headers = {
        ...Object.fromEntries(
          Object.entries(message.headers).filter(
            ([name]) => !/^list-unsubscribe(-post)?$/i.test(name),
          ),
        ),
        "List-Unsubscribe": `<${link}>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      };
    }
    // Nobody left in `to`: the others were copies of an email that no longer has a recipient.
    const nobody = outbound.to.length === 0;
    const skipped: SkippedRecipient[] = [
      ...addresses((address) => blocked.has(address)).map((address) => ({
        address,
        reason: blocked.get(address) as "suppressed" | "preference",
      })),
      ...(nobody ? addresses((address) => !blocked.has(address)) : []).map((address) => ({
        address,
        reason: "no_recipient" as const,
      })),
    ];

    const route = routes.get(message.kind) ?? { providers: [], delays: [] };
    let outcome: Outcome;
    if (nobody) outcome = { status: "skipped", attempts: 0 };
    else if (mode === "test") {
      const able = ableRoute(providers, route.providers, outbound);
      // As in production when the route names providers and none can take this email; a test
      // setup without any route still keeps every email.
      if (route.providers.length && !able.length) outcome = noProvider(outbound.kind);
      else {
        outbox.push({ ...outbound, route: able });
        outcome = { status: "sent", attempts: 0 };
      }
    } else if (mode === "development") outcome = await toMailpit(outbound, route.providers);
    else outcome = await transmit(outbound, route);

    if (store) {
      // One row per address (its first place wins: to, then cc, then bcc), as a database keys it.
      const firsts = all.filter(
        (each, index) => all.findIndex((other) => other.address === each.address) === index,
      );
      const recipients: StoredRecipient[] = firsts.map((each) => ({
        address: each.address,
        type: each.type,
        status:
          blocked.has(each.address) || nobody
            ? "skipped"
            : outcome.status === "failed"
              ? "failed"
              : "sent",
        ...(blocked.has(each.address)
          ? { reason: blocked.get(each.address) as string }
          : nobody
            ? { reason: "no_recipient" }
            : {}),
      }));
      try {
        await store.saveEmail({
          id: message.id,
          ...(tenant ? { tenant } : {}),
          from: message.from,
          subject: message.subject,
          kind: message.kind,
          ...(input.category ? { category: input.category } : {}),
          tags: message.tags,
          status: outcome.status,
          ...(outcome.provider ? { provider: outcome.provider } : {}),
          ...(outcome.providerMessageId ? { providerMessageId: outcome.providerMessageId } : {}),
          attempts: outcome.attempts,
          ...(outcome.error ? { error: outcome.error.message } : {}),
          ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}),
          createdAt: new Date(),
          recipients,
        });
      } catch (error) {
        // The email left already: failing the call would make the app send it twice.
        logger.warn(
          `Sendkora could not record email ${message.id}: ${redactSecrets(String(error), secrets)}`,
        );
      }
    }

    if (outcome.error) return { data: null, error: outcome.error };
    return {
      data: {
        id: message.id,
        status: outcome.status === "skipped" ? "skipped" : "sent",
        ...(outcome.provider ? { provider: outcome.provider } : {}),
        skipped,
      },
      error: null,
    };
  }

  /** Development: everything goes to Mailpit, never to a real provider, even when it is down. */
  async function toMailpit(message: OutboundMessage, route: string[]): Promise<Outcome> {
    try {
      const result = await mailpit(message, ableRoute(providers, route, message));
      return {
        status: "sent",
        provider: "mailpit",
        providerMessageId: result.providerMessageId,
        attempts: 1,
      };
    } catch (error) {
      const text =
        error instanceof MailpitUnavailable ? error.message : "Mailpit refused the email.";
      return {
        status: "failed",
        attempts: 1,
        error: { name: "mailpit_unavailable", statusCode: 503, message: text },
      };
    }
  }

  const noProvider = (kind: EmailKind): Outcome => ({
    status: "failed",
    attempts: 0,
    error: {
      name: "no_provider",
      statusCode: 422,
      message: `No provider of the ${kind} route can send this email.`,
    },
  });

  /** One email through its route, with the short in-memory retries. */
  async function transmit(
    message: OutboundMessage,
    route: { providers: string[]; delays: number[] },
  ): Promise<Outcome> {
    const delivery = await deliver(providers, route.providers, message, route.delays);
    if (delivery.ok)
      return {
        status: "sent",
        provider: delivery.provider,
        providerMessageId: delivery.result.providerMessageId,
        attempts: delivery.attempts,
      };
    if (delivery.reason === "no_provider") return noProvider(message.kind);
    return {
      status: "failed",
      attempts: delivery.attempts,
      error: {
        name: "provider_error",
        statusCode: 502,
        message: redactSecrets(
          delivery.error?.message ?? "Every provider of the route failed.",
          secrets,
        ),
      },
    };
  }

  /** Deletes the log older than the retention period (30 days by default): call it daily. */
  async function purge({ retentionDays = 30 }: { retentionDays?: number } = {}): Promise<number> {
    if (!store) return 0;
    return store.purge(new Date(Date.now() - retentionDays * 86_400_000));
  }

  const webhooks = {
    handle: createWebhookHandler(providers, store, options.onEvent, logger, secrets, (id) => {
      const declared = preferences?.category(id);
      return declared !== undefined && !declared.required;
    }),
  };

  /** The providers of the routes, each once, in route order: where a domain must be declared. */
  const routed = () =>
    [...new Set([...routes.values()].flatMap((route) => route.providers))].map(
      (name) => providers.get(name) as Provider,
    );
  const domains = {
    add: (domain: string) => addDomain(routed(), domain),
    verify: (setup: DomainSetup) => verifyDomain(routed(), setup),
  };

  return { mode, send, outbox, purge, store, webhooks, domains, preferences };
}

type Outcome = {
  status: "sent" | "failed" | "skipped";
  provider?: string;
  providerMessageId?: string;
  attempts: number;
  error?: SendError;
};

export type Sendkora = ReturnType<typeof createSendkora>;
