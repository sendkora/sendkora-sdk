import { addDomain, type DomainSetup, verifyDomain } from "./domains.ts";
import { readDate, type SendError, type SendInput, toOutbound } from "./message.ts";
import {
  createPreferences,
  isSubscribed,
  type PreferenceCategory,
  type PreferencesOptions,
  preferencesProblem,
} from "./preferences.ts";
import { MAILPIT_URL, MailpitUnavailable, mailpitTransport } from "./providers/mailpit.ts";
import {
  fromJobMessage,
  PASS_DELAYS,
  type Queue,
  type SendJob,
  stableId,
  toJobMessage,
} from "./queue.ts";
import { ableRoute, deliver, sleep } from "./route.ts";
import type { QueuedUpdate, Store, StoredEmail, StoredRecipient } from "./store.ts";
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
  /**
   * Sends from a worker instead of inside `send()`, and tries again for hours when every provider
   * is down (`pgBossQueue`, or your own). Needs a `store`. Test mode does not use it.
   */
  queue?: Queue;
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
  /** `queued`: a worker sends it; its result is in the store. */
  status: "sent" | "skipped" | "queued";
  /** The provider that accepted the email (production). */
  provider?: string;
  skipped: SkippedRecipient[];
};

export type SendResponse = { data: SendData; error: null } | { data: null; error: SendError };

/** An email kept by test mode, with the route it would have taken. */
export type OutboxEntry = OutboundMessage & { route: string[]; scheduledAt?: Date };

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

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The driver's code (ECONNREFUSED), when an error has one: safe to show, unlike its message. */
function codeOf(error: unknown): string {
  const { code, cause } = (error ?? {}) as { code?: unknown; cause?: { code?: unknown } };
  const found = String(code ?? cause?.code ?? "");
  return /^\w{1,40}$/.test(found) ? ` (${found})` : "";
}

/** Saved but never tried: its job may be missing. Adding it again is safe, its id is the same. */
const untried = (email: StoredEmail) => email.status === "queued" && email.attempts === 0;

/** Every address of an email with its place, in order. */
const addressed = (message: OutboundMessage) =>
  (["to", "cc", "bcc"] as const).flatMap((type) =>
    message[type].map((value) => ({ value, type, address: bareAddress(value) })),
  );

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
  const queue = options.queue;
  const logger = options.logger ?? console;
  if (!store && mode === "production")
    logger.warn(
      "Sendkora runs without a store: bounced addresses are not suppressed, idempotency keys and duplicate webhooks are not detected. Pass `store` (for example prismaStore) to keep them.",
    );
  if (queue && !store) fail("`queue` needs a `store`: the result of each email is kept there.");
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
      return errorOf(
        "internal_error",
        500,
        `Sendkora could not send this email: ${redactSecrets(reasonOf(error), secrets)}`,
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

    const scheduledAt = input.scheduledAt === undefined ? undefined : readDate(input.scheduledAt);
    if (scheduledAt === null)
      return errorOf(
        "validation_error",
        422,
        "`scheduledAt` must be a Date, or an ISO 8601 date with its time zone (2027-01-31T09:00:00Z).",
      );
    if (scheduledAt && !queue)
      return errorOf("validation_error", 422, "`scheduledAt` needs a `queue`.");

    const key = input.idempotencyKey;
    const earlier = store && key ? await store.findIdempotent(key, tenant) : null;
    const waiting = queue && earlier !== null && untried(earlier);
    // A failed first try is sent again: that is what a caller retrying with the key wants.
    if (earlier && earlier.status !== "failed" && !waiting) return replay(earlier);
    // Two calls with one key at the same moment get the same id: only one of them is saved.
    if (queue && key)
      message.id = waiting
        ? (earlier as StoredEmail).id
        : await stableId(tenant ?? null, key, earlier?.id ?? null);

    const { outbound, skipped } = await screen(message, category);
    if (waiting && earlier) {
      const refused = await enqueue(outbound, input.category, scheduledAt);
      return refused ? { data: null, error: refused } : replay(earlier);
    }

    let outcome: Outcome;
    if (queue && mode !== "test" && outbound.to.length) {
      const able = ableRoute(providers, routes.get(message.kind)?.providers ?? [], outbound);
      outcome =
        mode === "production" && !able.length
          ? noProvider(message.kind)
          : { status: "queued", attempts: 0 };
    } else outcome = await dispatch(outbound, scheduledAt);

    if (store) {
      const reasons = new Map(skipped.map((each) => [each.address, each.reason]));
      const everyone = addressed(message);
      // One row per address (its first place wins: to, then cc, then bcc), as a database keys it.
      const firsts = everyone.filter(
        (each, index) => everyone.findIndex((other) => other.address === each.address) === index,
      );
      const recipients = firsts.map(({ address, type }): StoredRecipient => {
        const reason = reasons.get(address);
        return reason
          ? { address, type, status: "skipped", reason }
          : { address, type, status: outcome.status };
      });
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
          ...(key ? { idempotencyKey: key } : {}),
          createdAt: new Date(),
          recipients,
        });
      } catch (error) {
        if (outcome.status === "queued") {
          // Saved all the same: by another call with this key, or by this one when only the
          // answer was lost. Never count on the other call to queue it: its own try may fail.
          const saved = await store.emails.get(message.id);
          if (!saved || saved.status === "failed") throw error;
          if (!untried(saved)) return replay(saved);
        }
        // The email left already: failing the call would make the app send it twice.
        else
          logger.warn(
            `Sendkora could not record email ${message.id}: ${redactSecrets(String(error), secrets)}`,
          );
      }
      if (outcome.status === "queued") {
        const refused = await enqueue(outbound, input.category, scheduledAt);
        if (refused) {
          // With a key it stays queued: another call may have added its job, and the next one will.
          const status = key ? "queued" : "failed";
          await record(message.id, { status, attempts: 0, error: refused.message });
          return { data: null, error: refused };
        }
      }
    }

    if (outcome.error) return { data: null, error: outcome.error };
    return {
      data: {
        id: message.id,
        status: outcome.status as SendData["status"],
        ...(outcome.provider ? { provider: outcome.provider } : {}),
        skipped,
      },
      error: null,
    };
  }

  /** The answer of an email already saved, for a call repeated with its idempotency key. */
  const replay = (email: StoredEmail): SendResponse => ({
    data: {
      id: email.id,
      status: email.status as SendData["status"],
      ...(email.provider ? { provider: email.provider } : {}),
      skipped: email.recipients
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
  });

  /**
   * Who may receive this email right now: the message without the suppressed addresses and those
   * who turned its category off, and with its unsubscribe headers. `send()` and the worker both
   * ask: someone may unsubscribe while the email waits.
   */
  async function screen(
    message: OutboundMessage,
    category: PreferenceCategory | undefined,
  ): Promise<{ outbound: OutboundMessage; skipped: SkippedRecipient[] }> {
    const { tenant } = message;
    const all = addressed(message);
    const unique = [...new Set(all.map((each) => each.address))];
    // Why an address does not receive this email: suppressed first, then its preference.
    const blocked = new Map<string, SkippedRecipient["reason"]>(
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
    const keep = (type: "to" | "cc" | "bcc") =>
      all
        .filter((each) => each.type === type && !blocked.has(each.address))
        .map((each) => each.value);
    const outbound = { ...message, to: keep("to"), cc: keep("cc"), bcc: keep("bcc") };
    // A category removed while the email waited: the headers made by `send()` stay.
    if (
      category &&
      preferences?.category(category.id) &&
      message.kind === "marketing" &&
      outbound.to[0]
    ) {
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
    if (!outbound.to.length)
      for (const address of unique) if (!blocked.has(address)) blocked.set(address, "no_recipient");
    return {
      outbound,
      skipped: [...blocked].map(([address, reason]) => ({ address, reason })),
    };
  }

  /** Sends an email that passed `screen()`, wherever this mode sends. */
  async function dispatch(outbound: OutboundMessage, scheduledAt?: Date): Promise<Outcome> {
    if (!outbound.to.length) return { status: "skipped", attempts: 0 };
    const route = routes.get(outbound.kind) ?? { providers: [], delays: [] };
    if (mode === "development") return toMailpit(outbound, route.providers);
    if (mode === "production") return transmit(outbound, route);
    const able = ableRoute(providers, route.providers, outbound);
    // As in production when the route names providers and none can take this email; a test
    // setup without any route still keeps every email.
    if (route.providers.length && !able.length) return noProvider(outbound.kind);
    outbox.push({ ...outbound, route: able, ...(scheduledAt ? { scheduledAt } : {}) });
    return { status: "sent", attempts: 0 };
  }

  /** Adds a job. In production its error is rewritten: a driver may quote the job, body included. */
  async function put(job: SendJob, options: { id: string; delaySeconds: number }): Promise<void> {
    try {
      await (queue as Queue).add(job, options);
    } catch (error) {
      const why = mode === "development" ? `: ${reasonOf(error)}` : `${codeOf(error)}.`;
      throw new Error(`The queue did not take this email${why}`);
    }
  }

  /** Puts the first job of an email in the queue; the error to answer when the queue refuses it. */
  async function enqueue(
    outbound: OutboundMessage,
    category: string | undefined,
    scheduledAt: Date | undefined,
  ): Promise<SendError | null> {
    const wait = scheduledAt ? Math.ceil((scheduledAt.getTime() - Date.now()) / 1000) : 0;
    try {
      await put(
        {
          message: toJobMessage(outbound),
          ...(category ? { category } : {}),
          pass: 0,
          attempts: 0,
        },
        { id: outbound.id, delaySeconds: Math.max(0, wait) },
      );
      return null;
    } catch (error) {
      return {
        name: "queue_unavailable",
        statusCode: 503,
        message: redactSecrets(reasonOf(error), secrets),
      };
    }
  }

  /** Records a result that must not fail the call: the email left, or its error is answered. */
  async function record(id: string, update: QueuedUpdate): Promise<void> {
    for (let tries = 0; ; tries++)
      try {
        return await (store as Store).updateQueued(id, update);
      } catch (error) {
        const delay = delays[tries];
        if (delay === undefined)
          return logger.warn(
            `Sendkora could not record email ${id}: ${redactSecrets(reasonOf(error), secrets)}`,
          );
        await sleep(delay);
      }
  }

  /**
   * The worker's side: one pass of a queued email through its route. It throws only when the
   * email did not leave and nothing was planned (the store or the queue is down): let the queue
   * deliver the job again. A job delivered twice sends nothing the second time.
   */
  async function processJob(job: SendJob): Promise<void> {
    if (!store || !queue)
      throw new SendkoraConfigError(
        "`processJob` needs the same `queue` and `store` as the app that sends.",
      );
    const { id, kind } = job.message;
    const email = await store.emails.get(id);
    if (!email) {
      const problem = `Email ${id} is in the queue but not in the store: do two apps share this queue?`;
      logger.warn(`Sendkora: ${problem}`);
      throw new Error(problem);
    }
    // Sent or failed since, or a pass that was already made.
    if (email.status !== "queued" || email.attempts > job.attempts) return;

    const { category } = job;
    const { outbound, skipped } = await screen(
      fromJobMessage(job.message),
      // Renamed or removed since: who turned it off still does not receive this email.
      preferences && category !== undefined
        ? (preferences.category(category) ?? { id: category, kind })
        : undefined,
    );
    const outcome = await dispatch(outbound);
    const attempts = job.attempts + outcome.attempts;
    const delaySeconds = outcome.temporary ? PASS_DELAYS[job.pass] : undefined;
    if (delaySeconds !== undefined) {
      const pass = job.pass + 1;
      // Planned first: stopping before the line below repeats a pass, it never loses the email.
      // `attempts` is in the id: a repeated pass that made more tries needs its own next job.
      await put(
        { ...job, message: toJobMessage(outbound), pass, attempts },
        { id: await stableId(id, pass, attempts), delaySeconds },
      );
      await store.updateQueued(id, {
        status: "queued",
        attempts,
        ...(outcome.error ? { error: outcome.error.message } : {}),
        skipped,
      });
      return;
    }

    const update: QueuedUpdate = {
      status: outcome.status,
      attempts,
      ...(outcome.provider ? { provider: outcome.provider } : {}),
      ...(outcome.providerMessageId ? { providerMessageId: outcome.providerMessageId } : {}),
      ...(outcome.error ? { error: outcome.error.message } : {}),
      skipped,
    };
    // Once the email left, an error here would make the queue send it a second time.
    if (outcome.status === "sent") return record(id, update);
    await store.updateQueued(id, update);
    if (outcome.error) logger.warn(`Sendkora gave up on email ${id}: ${outcome.error.message}`);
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
      temporary: delivery.temporary ?? false,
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

  return { mode, send, processJob, outbox, purge, store, webhooks, domains, preferences };
}

type Outcome = {
  status: StoredEmail["status"];
  provider?: string;
  providerMessageId?: string;
  attempts: number;
  error?: SendError;
  /** A provider was only down: a later pass may work. */
  temporary?: boolean;
};

export type Sendkora = ReturnType<typeof createSendkora>;
