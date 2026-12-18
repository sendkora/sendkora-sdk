import { type SendError, type SendInput, toOutbound } from "./message.ts";
import { ableRoute, deliver } from "./route.ts";
import type { EmailKind, OutboundMessage, Provider } from "./types.ts";
import { redactSecrets } from "./util.ts";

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
};

export type SkippedRecipient = { address: string; reason: "suppressed" | "preference" };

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

async function renderReact(element: unknown): Promise<{ html: string; text: string } | null> {
  let render: (node: unknown, options?: { plainText?: boolean }) => Promise<string>;
  try {
    ({ render } = (await import("@react-email/render")) as unknown as { render: typeof render });
  } catch {
    return null;
  }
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

  async function send(input: SendInput): Promise<SendResponse> {
    let prepared = input;
    if (input.react !== undefined) {
      const rendered = await renderReact(input.react);
      if (!rendered)
        return errorOf(
          "missing_dependency",
          500,
          "Install @react-email/render to send `react` emails.",
        );
      prepared = { ...input, html: input.html ?? rendered.html, text: input.text ?? rendered.text };
    }
    const read = toOutbound(prepared, crypto.randomUUID());
    if ("error" in read) return { data: null, error: read.error };
    const message = read.message;
    const route = routes.get(message.kind) ?? { providers: [], delays: [] };

    if (mode === "test") {
      outbox.push({ ...message, route: ableRoute(providers, route.providers, message) });
      return { data: { id: message.id, status: "sent", skipped: [] }, error: null };
    }
    if (mode === "development")
      return errorOf("mailpit_unavailable", 503, "Development mode is not available yet.");

    const delivery = await deliver(providers, route.providers, message, route.delays);
    if (delivery.ok)
      return {
        data: { id: message.id, status: "sent", provider: delivery.provider, skipped: [] },
        error: null,
      };
    if (delivery.reason === "no_provider")
      return errorOf(
        "no_provider",
        422,
        `No provider of the ${message.kind} route can send this email.`,
      );
    return errorOf(
      "provider_error",
      502,
      redactSecrets(delivery.error?.message ?? "Every provider of the route failed.", secrets),
    );
  }

  return { mode, send, outbox };
}

export type Sendkora = ReturnType<typeof createSendkora>;
