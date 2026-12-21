/*
 * Notification preferences and unsubscribe links. The app declares its categories; a send in a
 * category its recipient declined is skipped, and marketing emails carry a signed one-click
 * unsubscribe link (RFC 8058). The pages themselves are the app's (or @sendkora/react's).
 */
import type { Preference, Store } from "./store.ts";
import type { EmailKind } from "./types.ts";
import { fromBase64, hmacBytes, safeEqual, toBase64 } from "./util.ts";

export type PreferenceCategory = {
  /** How `send({ category })` names it: letters, digits, `.`, `_` or `-`. */
  id: string;
  kind: EmailKind;
  /** Always sent, whatever the recipient chose (security, receipts the law requires). */
  required?: boolean;
  /** What someone who never chose receives: true by default; false makes the category opt-in. */
  default?: boolean;
};

export type PreferencesOptions = {
  categories: PreferenceCategory[];
  /** The app's unsubscribe page: links add `?token=…`; https in production. */
  unsubscribeUrl: string;
  /**
   * Signs the links: 32 characters at least, kept secret like a password. To change it without
   * breaking the links already sent, pass `[newSecret, oldSecret]`: links are signed with the
   * first and read with any.
   */
  secret: string | string[];
};

/** Who a link is for. */
export type LinkSubject = { address: string; tenant?: string; category?: string };

export type CategoryState = PreferenceCategory & { required: boolean; subscribed: boolean };

/** What a preference center shows for the person of a link. */
export type PreferenceState = {
  address: string;
  tenant?: string;
  /** The category of the link, when it was made for one. */
  category?: string;
  categories: CategoryState[];
};

const ID = /^[A-Za-z0-9_.-]{1,64}$/;
const SCOPE = "sendkora-unsubscribe.";
const MIN_SECRET = 32;

const base64url = (bytes: Uint8Array) =>
  toBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromBase64url = (text: string) => {
  const plain = text.replace(/-/g, "+").replace(/_/g, "/");
  return fromBase64(plain + "=".repeat((4 - (plain.length % 4)) % 4));
};
const signature = async (secret: string, payload: string) =>
  base64url(new Uint8Array(await hmacBytes(secret, SCOPE + payload)));

/** A link token: the person (address, tenant, category) and an HMAC-SHA-256 of it. */
export async function signToken(secret: string, subject: LinkSubject): Promise<string> {
  const body = {
    a: subject.address.toLowerCase(),
    ...(subject.tenant ? { t: subject.tenant } : {}),
    ...(subject.category ? { c: subject.category } : {}),
  };
  const payload = base64url(new TextEncoder().encode(JSON.stringify(body)));
  return `${payload}.${await signature(secret, payload)}`;
}

/** The person of a token, or null when it was changed, signed by another secret or unreadable. */
export async function readToken(secret: string, token: string): Promise<LinkSubject | null> {
  const [payload, signed, extra] = String(token).split(".");
  if (!payload || !signed || extra !== undefined) return null;
  if (!safeEqual(signed, await signature(secret, payload))) return null;
  try {
    const body = JSON.parse(new TextDecoder().decode(fromBase64url(payload))) as Record<
      string,
      unknown
    >;
    if (typeof body.a !== "string") return null;
    return {
      address: body.a,
      ...(typeof body.t === "string" ? { tenant: body.t } : {}),
      ...(typeof body.c === "string" ? { category: body.c } : {}),
    };
  } catch {
    return null;
  }
}

/** Why these options cannot run, or null. */
export function preferencesProblem(
  options: PreferencesOptions,
  production: boolean,
): string | null {
  if (!Array.isArray(options.categories)) return "`preferences.categories` must be an array.";
  const secrets = [options.secret].flat();
  const seen = new Set<string>();
  for (const category of options.categories) {
    if (!ID.test(category?.id ?? ""))
      return `The preference category "${category?.id}" needs an id of letters, digits, ".", "_" or "-" (64 at most).`;
    if (seen.has(category.id)) return `The preference category "${category.id}" is declared twice.`;
    seen.add(category.id);
    if (category.kind !== "transactional" && category.kind !== "marketing")
      return `The preference category "${category.id}" needs a kind: "transactional" or "marketing".`;
    // Mail apps show an unsubscribe button on every marketing email: it must work.
    if (category.kind === "marketing" && category.required)
      return `The marketing category "${category.id}" cannot be required: people must be able to unsubscribe from marketing.`;
  }
  if (
    !secrets.length ||
    secrets.some((each) => typeof each !== "string" || each.length < MIN_SECRET)
  )
    return `\`preferences.secret\` must be at least ${MIN_SECRET} characters: it signs the unsubscribe links.`;
  let url: URL;
  try {
    url = new URL(options.unsubscribeUrl);
  } catch {
    return "`preferences.unsubscribeUrl` must be a full address, such as https://app.example.com/unsubscribe.";
  }
  if (url.protocol !== "https:" && (production || url.protocol !== "http:"))
    return "`preferences.unsubscribeUrl` must use https: mail apps only show one-click unsubscribe for https links.";
  return null;
}

/** Whether the address receives the category: its tenant's choice first, then the app's, then the default. */
export function isSubscribed(
  rows: Preference[],
  address: string,
  category: PreferenceCategory,
  tenant?: string,
): boolean {
  if (category.required) return true;
  const mine = rows.filter((row) => row.address === address && row.category === category.id);
  const chosen =
    (tenant ? mine.find((row) => row.tenant === tenant) : undefined) ??
    mine.find((row) => row.tenant === undefined);
  return chosen ? chosen.subscribed : category.default !== false;
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export function createPreferences(options: PreferencesOptions, store: Store) {
  const categories = new Map(options.categories.map((category) => [category.id, category]));
  const optional = () => options.categories.filter((category) => !category.required);
  const secrets = [options.secret].flat();
  const read = async (token: string) => {
    for (const secret of secrets) {
      const subject = await readToken(secret, token);
      if (subject) return subject;
    }
    return null;
  };

  function category(id: string): PreferenceCategory | undefined {
    return categories.get(id);
  }

  /** The unsubscribe page address of this person: in an email's footer or its List-Unsubscribe. */
  async function url(subject: LinkSubject): Promise<string> {
    if (subject.category !== undefined && !categories.has(subject.category))
      throw new Error(`Unknown preference category "${subject.category}".`);
    const link = new URL(options.unsubscribeUrl);
    link.searchParams.set("token", await signToken(secrets[0] as string, subject));
    return link.toString();
  }

  async function state(subject: LinkSubject): Promise<PreferenceState> {
    const rows = await store.preferences({
      addresses: [subject.address],
      ...(subject.tenant ? { tenant: subject.tenant } : {}),
    });
    return {
      address: subject.address,
      ...(subject.tenant ? { tenant: subject.tenant } : {}),
      ...(subject.category ? { category: subject.category } : {}),
      categories: options.categories.map((each) => ({
        ...each,
        required: each.required === true,
        subscribed: isSubscribed(rows, subject.address, each, subject.tenant),
      })),
    };
  }

  async function save(subject: LinkSubject, changes: Record<string, boolean>) {
    for (const [id, subscribed] of Object.entries(changes)) {
      const declared = categories.get(id);
      if (!declared || declared.required || typeof subscribed !== "boolean") continue;
      await store.setPreference({
        address: subject.address,
        ...(subject.tenant ? { tenant: subject.tenant } : {}),
        category: id,
        subscribed,
      });
    }
  }

  /** A form lists the categories it shows (`category`) and the ticked ones (`subscribed`). */
  function fromForm(form: FormData): Record<string, boolean> {
    const ticked = new Set(form.getAll("subscribed").map(String));
    return Object.fromEntries(
      form.getAll("category").map((id) => [String(id), ticked.has(String(id))]),
    );
  }

  /** The preference center of a link's person, or null for a bad token. */
  async function get(token: string): Promise<PreferenceState | null> {
    const subject = await read(token);
    return subject ? state(subject) : null;
  }

  /** Saves a preference center (a form, or `{ [category]: boolean }`); required categories stay on. */
  async function update(
    token: string,
    changes: FormData | Record<string, boolean>,
  ): Promise<PreferenceState | null> {
    const subject = await read(token);
    if (!subject) return null;
    await save(subject, changes instanceof FormData ? fromForm(changes) : changes);
    return state(subject);
  }

  /**
   * The POST of the unsubscribe page: a mail app's one-click request (200), or the preference
   * center's form, saved, then sent back with `saved=1` (303) to `redirectTo`, the
   * `unsubscribeUrl` by default. Built from the configuration, never from the request's own
   * address, which a proxy may have changed.
   */
  async function handle(
    request: Request,
    { redirectTo }: { redirectTo?: string } = {},
  ): Promise<Response> {
    if (request.method !== "POST") return json(405, { error: "Use POST." });
    const token = new URL(request.url).searchParams.get("token") ?? "";
    const subject = await read(token);
    if (!subject) return json(400, { error: "This link is not valid." });
    const form = await request.formData().catch(() => null);
    if (form?.has("category")) {
      await save(subject, fromForm(form));
      const back = new URL(redirectTo ?? options.unsubscribeUrl, options.unsubscribeUrl);
      back.searchParams.set("token", token);
      back.searchParams.set("saved", "1");
      return new Response(null, { status: 303, headers: { location: back.toString() } });
    }
    // RFC 8058: the one-click body, and nothing else, unsubscribes.
    if (form?.get("List-Unsubscribe") !== "One-Click")
      return json(400, { error: "Send the form of the page, or List-Unsubscribe=One-Click." });
    const off = subject.category
      ? [subject.category]
      : optional()
          .filter((each) => each.kind === "marketing")
          .map((each) => each.id);
    await save(subject, Object.fromEntries(off.map((id) => [id, false])));
    return json(200, { unsubscribed: true });
  }

  return { category, url, get, update, handle };
}

export type Preferences = ReturnType<typeof createPreferences>;
