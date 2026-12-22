/*
 * Sendkora's Store on Prisma: the five models of schema.prisma, in the app's own database.
 * The rules (how an event changes a recipient, how stats count) come from @sendkora/core,
 * so this store and the memory store cannot disagree.
 */
import {
  aggregateStats,
  applyEventToRecipient,
  type EmailFilter,
  limitOf,
  MAX_LIMIT,
  type NormalizedEvent,
  type Preference,
  type Store,
  type StoredEmail,
  type StoredRecipient,
  type Suppression,
} from "@sendkora/core";

// Structural type: no dependency on @prisma/client, whose generated types are the app's own.
// biome-ignore lint/suspicious/noExplicitAny: generated client types are app-specific
type AnyArgs = any;
type Delegate = {
  create(args: AnyArgs): Promise<AnyArgs>;
  findUnique(args: AnyArgs): Promise<AnyArgs | null>;
  findFirst(args: AnyArgs): Promise<AnyArgs | null>;
  findMany(args?: AnyArgs): Promise<AnyArgs[]>;
  update(args: AnyArgs): Promise<AnyArgs>;
  updateMany(args: AnyArgs): Promise<{ count: number }>;
  deleteMany(args: AnyArgs): Promise<{ count: number }>;
};
export type PrismaLike = {
  sendkoraEmail: Delegate;
  sendkoraRecipient: Delegate;
  sendkoraEvent: Delegate;
  sendkoraSuppression: Delegate;
  sendkoraPreference: Delegate;
};

type Row = Record<string, AnyArgs>;

const DATES = [
  "deliveredAt",
  "openedAt",
  "clickedAt",
  "bouncedAt",
  "complainedAt",
  "failedAt",
] as const;
const newestFirst = [{ createdAt: "desc" }, { id: "desc" }];
const withRecipients = { recipients: true };
const isConflict = (error: unknown) => (error as { code?: unknown } | null)?.code === "P2002";

/** Keeps only the fields that hold a value: null in the database is "absent" in Sendkora. */
const defined = <T extends Row>(row: T) =>
  Object.fromEntries(
    Object.entries(row).filter(([, value]) => value !== null && value !== undefined),
  ) as T;

function toRecipient(row: Row): StoredRecipient {
  const { emailId: _email, ...rest } = row;
  return defined(rest) as StoredRecipient;
}

function toEmail(row: Row): StoredEmail {
  const { recipients, events: _events, ...rest } = row;
  return {
    ...defined(rest),
    tags: row.tags ?? [],
    recipients: (recipients ?? []).map(toRecipient),
  } as StoredEmail;
}

const toEvent = (row: Row): NormalizedEvent => defined(row) as NormalizedEvent;
const toSuppression = (row: Row): Suppression => {
  const { id: _id, ...rest } = row;
  return defined(rest) as Suppression;
};

const toPreference = (row: Row): Preference => {
  const { id: _id, ...rest } = row;
  return defined(rest) as Preference;
};

/** The where of a tenant: `tenant: undefined` would filter nothing in Prisma. */
const tenantIs = (tenant?: string) => ({ tenant: tenant ?? null });
const appliesTo = (tenant?: string) =>
  tenant === undefined ? { tenant: null } : { OR: [{ tenant: null }, { tenant }] };

function emailWhere(filter: EmailFilter) {
  return {
    ...(filter.tenant !== undefined ? { tenant: filter.tenant } : {}),
    ...(filter.status ? { status: filter.status } : {}),
    ...(filter.kind ? { kind: filter.kind } : {}),
    ...(filter.category ? { category: filter.category } : {}),
    ...(filter.provider ? { provider: filter.provider } : {}),
    ...(filter.from || filter.to
      ? {
          createdAt: {
            ...(filter.from ? { gte: filter.from } : {}),
            ...(filter.to ? { lt: filter.to } : {}),
          },
        }
      : {}),
    ...(filter.address ? { recipients: { some: { address: filter.address.toLowerCase() } } } : {}),
  };
}

export function prismaStore(prisma: PrismaLike): Store {
  const db = prisma;

  async function findEmail(event: NormalizedEvent): Promise<Row | null> {
    if (event.emailId) {
      const byId = await db.sendkoraEmail.findUnique({
        where: { id: event.emailId },
        include: withRecipients,
      });
      if (byId) return byId;
    }
    if (!event.providerMessageId) return null;
    return db.sendkoraEmail.findFirst({
      where: { providerMessageId: event.providerMessageId },
      include: withRecipients,
    });
  }

  return {
    async saveEmail(email) {
      const { recipients, ...row } = email;
      await db.sendkoraEmail.create({
        data: { ...row, recipients: { create: recipients.map((recipient) => ({ ...recipient })) } },
      });
    },

    async updateQueued(id, { status, attempts, provider, providerMessageId, error, skipped = [] }) {
      const where = { id, status: "queued" };
      if (!(await db.sendkoraEmail.findFirst({ where }))) return;
      // The email last: cut before it, the update can be made again.
      const queued = { emailId: id, status: "queued" };
      for (const { address, reason } of skipped)
        await db.sendkoraRecipient.updateMany({
          where: { ...queued, address },
          data: { status: "skipped", reason },
        });
      if (status !== "queued")
        await db.sendkoraRecipient.updateMany({ where: queued, data: { status } });
      await db.sendkoraEmail.updateMany({
        where,
        // `undefined` leaves a column as it is; the error is always replaced.
        data: { status, attempts, provider, providerMessageId, error: error ?? null },
      });
    },

    async findIdempotent(key, tenant) {
      const row = await db.sendkoraEmail.findFirst({
        where: { idempotencyKey: key, ...tenantIs(tenant) },
        orderBy: newestFirst,
        include: withRecipients,
      });
      return row ? toEmail(row) : null;
    },

    async applyEvent(event) {
      const row = await findEmail(event);
      const email = row ? toEmail(row) : null;
      if (await db.sendkoraEvent.findUnique({ where: { dedupeKey: event.dedupeKey } }))
        return { duplicate: true, email };

      // The recipient first, the event last: if anything fails between them the provider retries,
      // and applying an event twice changes nothing (first dates win, statuses only rise).
      if (email) {
        email.recipients = await Promise.all(
          email.recipients.map(async (recipient) => {
            if (recipient.address !== event.recipient) return recipient;
            const next = applyEventToRecipient(recipient, event);
            // Only what changed: two webhooks for one recipient at once do not undo each other.
            const changes = Object.fromEntries(
              (["status", "reason", ...DATES] as const)
                .filter((field) => next[field] !== recipient[field])
                .map((field) => [field, next[field]]),
            );
            if (Object.keys(changes).length)
              await db.sendkoraRecipient.update({
                where: { emailId_address: { emailId: email.id, address: recipient.address } },
                data: changes,
              });
            return next;
          }),
        );
      }

      try {
        await db.sendkoraEvent.create({
          // Only the columns of the table: a field added to events later would make Prisma throw.
          data: {
            dedupeKey: event.dedupeKey,
            type: event.type,
            provider: event.provider,
            recipient: event.recipient,
            providerMessageId: event.providerMessageId,
            tenant: event.tenant,
            occurredAt: event.occurredAt,
            reason: event.reason,
            // An event for an email this database does not have keeps no dangling key.
            emailId: email?.id ?? null,
          },
        });
      } catch (error) {
        if (isConflict(error)) return { duplicate: true, email };
        throw error;
      }
      return { duplicate: false, email };
    },

    async suppressed(addresses, tenant) {
      const rows = await db.sendkoraSuppression.findMany({
        where: {
          address: { in: [...new Set(addresses.map((address) => address.toLowerCase()))] },
          ...appliesTo(tenant),
        },
      });
      return [...new Set(rows.map((row) => row.address as string))];
    },

    async suppress({ address, tenant, reason }) {
      const where = { address: address.toLowerCase(), ...tenantIs(tenant) };
      // Checked first: a unique index treats two app-wide (NULL tenant) rows as distinct.
      if (await db.sendkoraSuppression.findFirst({ where })) return;
      try {
        await db.sendkoraSuppression.create({ data: { ...where, reason } });
      } catch (error) {
        if (!isConflict(error)) throw error;
      }
    },

    async unsuppress(address, tenant) {
      await db.sendkoraSuppression.deleteMany({
        where: { address: address.toLowerCase(), ...tenantIs(tenant) },
      });
    },

    async preferences({ addresses, category, tenant }) {
      if (!addresses.length) return [];
      const rows = await db.sendkoraPreference.findMany({
        where: {
          address: { in: [...new Set(addresses.map((address) => address.toLowerCase()))] },
          ...(category !== undefined ? { category } : {}),
          ...appliesTo(tenant || undefined),
        },
      });
      return rows.map(toPreference);
    },

    async setPreference({ address, tenant, category, subscribed }) {
      const where = { address: address.toLowerCase(), ...tenantIs(tenant || undefined), category };
      const data = { subscribed, updatedAt: new Date() };
      // Looked up first, like suppressions. A unique index lets two app-wide (NULL) rows in when
      // two first writes meet: every matching row is updated, so a duplicate never disagrees.
      const replace = async () =>
        (await db.sendkoraPreference.updateMany({ where, data })).count > 0;
      if (await replace()) return;
      try {
        await db.sendkoraPreference.create({ data: { ...where, ...data } });
      } catch (error) {
        // Created at the same moment by another request: replace that one.
        if (!isConflict(error) || !(await replace())) throw error;
      }
    },

    async stats(query) {
      // shortcut: aggregation in memory, move to an SQL groupBy once an app passes ~100,000 recipients per period.
      const rows = await db.sendkoraEmail.findMany({
        where: {
          createdAt: { gte: query.from, lt: query.to },
          ...(query.tenant !== undefined ? { tenant: query.tenant } : {}),
        },
        include: withRecipients,
      });
      return aggregateStats(rows.map(toEmail), query);
    },

    emails: {
      async list(filter = {}) {
        const rows = await db.sendkoraEmail.findMany({
          where: emailWhere(filter),
          orderBy: newestFirst,
          take: limitOf(filter.limit),
          include: withRecipients,
        });
        return rows.map(toEmail);
      },
      async get(id) {
        const row = await db.sendkoraEmail.findUnique({ where: { id }, include: withRecipients });
        if (!row) return null;
        const events = await db.sendkoraEvent.findMany({
          where: { emailId: id },
          orderBy: [{ occurredAt: "asc" }],
        });
        return { ...toEmail(row), events: events.map(toEvent) };
      },
    },

    async failures(query = {}) {
      const rows = await db.sendkoraEmail.findMany({
        where: {
          ...(query.tenant !== undefined ? { tenant: query.tenant } : {}),
          OR: [
            { status: "failed" },
            { recipients: { some: { status: { in: ["failed", "bounced"] } } } },
          ],
        },
        orderBy: newestFirst,
        take: limitOf(query.limit),
        include: withRecipients,
      });
      return rows.map(toEmail);
    },

    async recipient(address, tenant) {
      const lower = address.toLowerCase();
      const scope = { address: lower, ...(tenant === undefined ? {} : appliesTo(tenant)) };
      const [emails, suppressions, preferences] = await Promise.all([
        db.sendkoraEmail.findMany({
          where: emailWhere({ address: lower, ...(tenant !== undefined ? { tenant } : {}) }),
          orderBy: newestFirst,
          // shortcut: the 200 latest emails of the address, add paging when an admin needs more.
          take: MAX_LIMIT,
          include: withRecipients,
        }),
        db.sendkoraSuppression.findMany({ where: scope, orderBy: [{ createdAt: "asc" }] }),
        db.sendkoraPreference.findMany({ where: scope, orderBy: [{ category: "asc" }] }),
      ]);
      return {
        emails: emails.map(toEmail),
        suppressions: suppressions.map(toSuppression),
        preferences: preferences.map(toPreference),
      };
    },

    async purge(before) {
      // Recipients and their events go with their email (onDelete: Cascade).
      await db.sendkoraEvent.deleteMany({ where: { occurredAt: { lt: before } } });
      const { count } = await db.sendkoraEmail.deleteMany({
        where: { createdAt: { lt: before }, status: { not: "queued" } },
      });
      return count;
    },
  };
}
