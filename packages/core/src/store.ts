/*
 * Where Sendkora keeps its log in the app's own database: emails, recipients, events and
 * suppressions. The rules shared by every store (how an event changes a recipient, how stats
 * are counted) live here, so a Prisma store and the memory store cannot disagree.
 */
import type { EmailKind, NormalizedEvent, Tag } from "./types.ts";

export type RecipientStatus =
  | "queued"
  | "sent"
  | "delivered"
  | "delayed"
  | "soft_bounced"
  | "bounced"
  | "complained"
  | "failed"
  | "skipped";

export type StoredRecipient = {
  /** Lowercase, without the name. */
  address: string;
  type: "to" | "cc" | "bcc";
  status: RecipientStatus;
  reason?: string;
  deliveredAt?: Date;
  openedAt?: Date;
  clickedAt?: Date;
  bouncedAt?: Date;
  complainedAt?: Date;
  failedAt?: Date;
};

export type StoredEmail = {
  id: string;
  tenant?: string;
  from: string;
  subject: string;
  kind: EmailKind;
  category?: string;
  tags: Tag[];
  /** `queued`: waiting in the queue for its first or its next try. */
  status: "queued" | "sent" | "failed" | "skipped";
  provider?: string;
  providerMessageId?: string;
  attempts: number;
  /** Why the email failed, without any secret. */
  error?: string;
  idempotencyKey?: string;
  createdAt: Date;
  recipients: StoredRecipient[];
};

/** What one pass of the worker changes on an email that was still queued. */
export type QueuedUpdate = {
  status: StoredEmail["status"];
  attempts: number;
  provider?: string;
  providerMessageId?: string;
  /** Replaces the last error; left out, it is cleared. */
  error?: string;
  /** Recipients left out since the email was queued (suppressed, unsubscribed). */
  skipped?: { address: string; reason: string }[];
};

export type Suppression = {
  address: string;
  /** Without a tenant, the address is suppressed for the whole app. */
  tenant?: string;
  reason: "bounced" | "complained" | "manual";
  createdAt: Date;
};

/** What one person chose for one category. Without a tenant, the choice holds for the whole app. */
export type Preference = {
  address: string;
  tenant?: string;
  category: string;
  subscribed: boolean;
  updatedAt: Date;
};

export type PreferenceQuery = {
  addresses: string[];
  /** Every category when left out. */
  category?: string;
  /** The app-wide choices, plus this tenant's when given. */
  tenant?: string;
};

export type StatsQuery = {
  /** Emails created from this date (included)… */
  from: Date;
  /** …to this one (excluded). */
  to: Date;
  tenant?: string;
  groupBy?: "day" | "kind" | "category" | "provider" | "tag";
};

export type StatsRow = {
  key: string;
  sent: number;
  delivered: number;
  bounced: number;
  complained: number;
  failed: number;
  opened: number;
  clicked: number;
  deliveryRate: number;
  bounceRate: number;
  complaintRate: number;
  openRate: number;
  clickRate: number;
};

export type EmailFilter = {
  tenant?: string;
  status?: StoredEmail["status"];
  kind?: EmailKind;
  category?: string;
  provider?: string;
  /** Emails sent to this address. */
  address?: string;
  from?: Date;
  to?: Date;
  /** 50 by default, 200 at most. */
  limit?: number;
};

export type EmailWithEvents = StoredEmail & { events: NormalizedEvent[] };

export interface Store {
  /** Rejects when an email with this id exists: two calls never save the same email. */
  saveEmail(email: StoredEmail): Promise<void>;
  /**
   * Updates an email whose status is `queued`; any other email stays as it is. Its recipients
   * still `queued` become `skipped` (the ones listed) or take the new status: a recipient that a
   * webhook moved already keeps its status.
   */
  updateQueued(id: string, update: QueuedUpdate): Promise<void>;
  findIdempotent(key: string, tenant?: string): Promise<StoredEmail | null>;
  /** Records the event once (dedupeKey) and updates its recipient. */
  applyEvent(event: NormalizedEvent): Promise<{ duplicate: boolean; email: StoredEmail | null }>;
  /** The addresses of the list that must not receive email (for this tenant or the whole app). */
  suppressed(addresses: string[], tenant?: string): Promise<string[]>;
  suppress(entry: {
    address: string;
    tenant?: string;
    reason: Suppression["reason"];
  }): Promise<void>;
  unsuppress(address: string, tenant?: string): Promise<void>;
  preferences(query: PreferenceQuery): Promise<Preference[]>;
  /** Creates or replaces the choice of this address, tenant and category. */
  setPreference(entry: Omit<Preference, "updatedAt">): Promise<void>;
  stats(query: StatsQuery): Promise<StatsRow[]>;
  emails: {
    list(filter?: EmailFilter): Promise<StoredEmail[]>;
    get(id: string): Promise<EmailWithEvents | null>;
  };
  failures(query?: { tenant?: string; limit?: number }): Promise<StoredEmail[]>;
  recipient(
    address: string,
    tenant?: string,
  ): Promise<{ emails: StoredEmail[]; suppressions: Suppression[]; preferences: Preference[] }>;
  /**
   * Deletes emails and events older than the date, and returns the number of emails deleted.
   * Suppressions, preferences and emails still queued stay.
   */
  purge(before: Date): Promise<number>;
}

export const DEFAULT_LIMIT = 50;
export const MAX_LIMIT = 200;
export const limitOf = (limit?: number) =>
  Math.max(1, Math.min(Math.floor(limit ?? DEFAULT_LIMIT), MAX_LIMIT));

// A later event of lower rank does not undo a higher one: "delayed" never replaces "delivered",
// but a bounce or a complaint after delivery does.
const RANK: Record<RecipientStatus, number> = {
  skipped: -2,
  queued: -1,
  sent: 0,
  delayed: 1,
  soft_bounced: 2,
  delivered: 3,
  failed: 4,
  bounced: 5,
  complained: 6,
};
const DATE_OF: Partial<Record<NormalizedEvent["type"], keyof StoredRecipient>> = {
  delivered: "deliveredAt",
  opened: "openedAt",
  clicked: "clickedAt",
  bounced: "bouncedAt",
  complained: "complainedAt",
  failed: "failedAt",
};

/** What an event changes on its recipient. */
export function applyEventToRecipient(
  recipient: StoredRecipient,
  event: NormalizedEvent,
): StoredRecipient {
  if (recipient.status === "skipped") return recipient;
  const next = { ...recipient };
  const dateField = DATE_OF[event.type];
  if (dateField && next[dateField] === undefined)
    (next as Record<string, unknown>)[dateField] = event.occurredAt;
  const status = event.type as RecipientStatus;
  if (status in RANK && RANK[status] >= RANK[next.status]) {
    next.status = status;
    if (event.reason) next.reason = event.reason;
  }
  return next;
}

/** Whether a suppression applies to a send of this tenant. */
export const suppressionApplies = (entry: { tenant?: string | null }, tenant?: string) =>
  entry.tenant == null || entry.tenant === tenant;

const rate = (count: number, total: number) =>
  total === 0 ? 0 : Math.round((count / total) * 10_000) / 10_000;

function keysOf(email: StoredEmail, groupBy: StatsQuery["groupBy"]): string[] {
  switch (groupBy) {
    case "day":
      return [email.createdAt.toISOString().slice(0, 10)];
    case "kind":
      return [email.kind];
    case "category":
      return [email.category ?? "none"];
    case "provider":
      return [email.provider ?? "none"];
    case "tag":
      return email.tags.map((tag) => `${tag.name}:${tag.value}`);
    default:
      return ["all"];
  }
}

/** Counts recipients (not emails): what an "Emails" page of an app's admin shows. */
export function aggregateStats(emails: StoredEmail[], query: StatsQuery): StatsRow[] {
  const rows = new Map<string, StatsRow>();
  for (const email of emails) {
    if (email.createdAt < query.from || email.createdAt >= query.to) continue;
    if (query.tenant !== undefined && email.tenant !== query.tenant) continue;
    for (const key of keysOf(email, query.groupBy)) {
      const row = rows.get(key) ?? {
        key,
        sent: 0,
        delivered: 0,
        bounced: 0,
        complained: 0,
        failed: 0,
        opened: 0,
        clicked: 0,
        deliveryRate: 0,
        bounceRate: 0,
        complaintRate: 0,
        openRate: 0,
        clickRate: 0,
      };
      for (const recipient of email.recipients) {
        if (recipient.status === "skipped") continue;
        if (email.status === "failed" || recipient.failedAt) row.failed++;
        if (email.status !== "sent") continue;
        row.sent++;
        if (recipient.deliveredAt) row.delivered++;
        if (recipient.bouncedAt) row.bounced++;
        if (recipient.complainedAt) row.complained++;
        if (recipient.openedAt) row.opened++;
        if (recipient.clickedAt) row.clicked++;
      }
      rows.set(key, row);
    }
  }
  return [...rows.values()]
    .map((row) => ({
      ...row,
      deliveryRate: rate(row.delivered, row.sent),
      bounceRate: rate(row.bounced, row.sent),
      complaintRate: rate(row.complained, row.sent),
      openRate: rate(row.opened, row.sent),
      clickRate: rate(row.clicked, row.sent),
    }))
    .sort((a, b) => a.key.localeCompare(b.key));
}
