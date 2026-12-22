/*
 * One Store for the three dialects: their query builders share an API, not their types.
 * The rules (how an event changes a recipient, how stats count) come from @sendkora/core,
 * so this store, the Prisma one and the memory one cannot disagree.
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
import {
  and,
  asc,
  count,
  desc,
  eq,
  getTableColumns,
  gte,
  inArray,
  isNull,
  lt,
  ne,
  or,
} from "drizzle-orm";

// biome-ignore lint/suspicious/noExplicitAny: pg, mysql and sqlite builders have the same API but unrelated types
type Any = any;
type Row = Record<string, Any>;
export type SendkoraTables = {
  emails: Any;
  recipients: Any;
  events: Any;
  suppressions: Any;
  preferences: Any;
};

const DATES = [
  "deliveredAt",
  "openedAt",
  "clickedAt",
  "bouncedAt",
  "complainedAt",
  "failedAt",
] as const;

const UNIQUE_CODES = new Set([
  "23505", // PostgreSQL
  "ER_DUP_ENTRY", // MySQL, MariaDB
  "SQLITE_CONSTRAINT_PRIMARYKEY",
  "SQLITE_CONSTRAINT_UNIQUE",
]);
// D1 and some serverless drivers give only a message.
const UNIQUE_MESSAGE = /UNIQUE constraint failed|Duplicate entry/;

/** A unique-key violation, wherever the driver and Drizzle put its code. */
export function isConflict(error: unknown): boolean {
  for (let e = error as Row | undefined, depth = 0; e && depth < 5; e = e.cause, depth++)
    if (
      UNIQUE_CODES.has(e.code) ||
      UNIQUE_CODES.has(e.extendedCode) ||
      e.errno === 1062 ||
      UNIQUE_MESSAGE.test(String(e.message ?? ""))
    )
      return true;
  return false;
}

/** D1 binds at most 100 parameters per query; lists are sent in slices below that. */
const MAX_PARAMS = 90;
const slices = <T>(list: T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, i) =>
    list.slice(i * size, (i + 1) * size),
  );

/** Keeps only the fields that hold a value: null in the database is "absent" in Sendkora. */
const defined = <T extends Row>(row: T) =>
  Object.fromEntries(
    Object.entries(row).filter(([, value]) => value !== null && value !== undefined),
  ) as T;

/** Only the table's own columns: an object with more fields must not reach the insert. */
const pick = (table: Any, row: Row) =>
  Object.fromEntries(Object.keys(getTableColumns(table)).map((name) => [name, row[name]]));

function toRecipient(row: Row): StoredRecipient {
  const { emailId: _email, ...rest } = row;
  return defined(rest) as StoredRecipient;
}

const toEvent = (row: Row): NormalizedEvent => defined(row) as NormalizedEvent;
const toSuppression = (row: Row): Suppression => {
  const { id: _id, ...rest } = row;
  return defined(rest) as Suppression;
};
const toPreference = (row: Row): Preference => {
  const { id: _id, ...rest } = row;
  // SQLite drivers without Drizzle's boolean mode would hand back 0 or 1.
  return { ...defined(rest), subscribed: Boolean(row.subscribed) } as Preference;
};

export function createStore(db: Any, t: SendkoraTables): Store {
  const { emails: E, recipients: R, events: V, suppressions: S, preferences: P } = t;
  const newestFirst = [desc(E.createdAt), desc(E.id)];

  /** The where of a tenant: no tenant is the app-wide row, not "any tenant". */
  const tenantIs = (column: Any, tenant?: string) =>
    tenant === undefined ? isNull(column) : eq(column, tenant);
  const appliesTo = (tenant?: string, column: Any = S.tenant) =>
    tenant === undefined ? isNull(column) : or(isNull(column), eq(column, tenant));
  const emailsWhereRecipient = (condition: Any) =>
    inArray(E.id, db.select({ id: R.emailId }).from(R).where(condition));

  function emailWhere(filter: EmailFilter) {
    return and(
      filter.tenant !== undefined ? eq(E.tenant, filter.tenant) : undefined,
      filter.status ? eq(E.status, filter.status) : undefined,
      filter.kind ? eq(E.kind, filter.kind) : undefined,
      filter.category ? eq(E.category, filter.category) : undefined,
      filter.provider ? eq(E.provider, filter.provider) : undefined,
      filter.from ? gte(E.createdAt, filter.from) : undefined,
      filter.to ? lt(E.createdAt, filter.to) : undefined,
      filter.address
        ? emailsWhereRecipient(eq(R.address, filter.address.toLowerCase()))
        : undefined,
    );
  }

  /** Rows of emails with their recipients; `recipients` reads them for every row at once. */
  async function withRecipients(rows: Row[], recipients?: Row[]): Promise<StoredEmail[]> {
    if (!rows.length) return [];
    const all: Row[] = recipients ?? [];
    if (!recipients)
      for (const ids of slices(
        rows.map((row) => row.id),
        MAX_PARAMS,
      ))
        all.push(...(await db.select().from(R).where(inArray(R.emailId, ids))));
    const byEmail = new Map<string, Row[]>();
    for (const recipient of all)
      byEmail.set(recipient.emailId, [...(byEmail.get(recipient.emailId) ?? []), recipient]);
    return rows.map(
      (row) =>
        ({
          ...defined(row),
          tags: row.tags ?? [],
          recipients: (byEmail.get(row.id) ?? []).map(toRecipient),
        }) as StoredEmail,
    );
  }

  const one = async (query: Any): Promise<Row | null> => (await query.limit(1))[0] ?? null;

  async function findEmail(event: NormalizedEvent): Promise<StoredEmail | null> {
    let row = event.emailId ? await one(db.select().from(E).where(eq(E.id, event.emailId))) : null;
    if (!row && event.providerMessageId)
      row = await one(db.select().from(E).where(eq(E.providerMessageId, event.providerMessageId)));
    return row ? ((await withRecipients([row]))[0] ?? null) : null;
  }

  return {
    async saveEmail(email) {
      await db.insert(E).values(pick(E, email));
      if (!email.recipients.length) return;
      const rows = email.recipients.map((recipient) =>
        pick(R, { ...recipient, emailId: email.id }),
      );
      const perInsert = Math.floor(MAX_PARAMS / Object.keys(getTableColumns(R)).length);
      try {
        for (const slice of slices(rows, perInsert)) await db.insert(R).values(slice);
      } catch (error) {
        // No email without its recipients: a transaction would do, but sync SQLite drivers take none.
        await db
          .delete(R)
          .where(eq(R.emailId, email.id))
          .catch(() => {});
        await db
          .delete(E)
          .where(eq(E.id, email.id))
          .catch(() => {});
        throw error;
      }
    },

    async updateQueued(id, { status, attempts, provider, providerMessageId, error, skipped = [] }) {
      const queued = and(eq(E.id, id), eq(E.status, "queued"));
      // Looked up first: the drivers do not agree on how they count updated rows.
      if (!(await one(db.select({ id: E.id }).from(E).where(queued)))) return;
      // The email last: cut before it, the update can be made again.
      const waiting = and(eq(R.emailId, id), eq(R.status, "queued"));
      for (const { address, reason } of skipped)
        await db
          .update(R)
          .set({ status: "skipped", reason })
          .where(and(waiting, eq(R.address, address)));
      if (status !== "queued") await db.update(R).set({ status }).where(waiting);
      await db
        .update(E)
        // `undefined` leaves a column as it is; the error is always replaced.
        .set({ status, attempts, provider, providerMessageId, error: error ?? null })
        .where(queued);
    },

    async findIdempotent(key, tenant) {
      const row = await one(
        db
          .select()
          .from(E)
          .where(and(eq(E.idempotencyKey, key), tenantIs(E.tenant, tenant)))
          .orderBy(...newestFirst),
      );
      return row ? ((await withRecipients([row]))[0] ?? null) : null;
    },

    async applyEvent(event) {
      const email = await findEmail(event);
      if (await one(db.select().from(V).where(eq(V.dedupeKey, event.dedupeKey))))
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
              await db
                .update(R)
                .set(changes)
                .where(and(eq(R.emailId, email.id), eq(R.address, recipient.address)));
            return next;
          }),
        );
      }

      try {
        // An event for an email this database does not have keeps no dangling key.
        await db.insert(V).values(pick(V, { ...event, emailId: email?.id ?? null }));
      } catch (error) {
        if (isConflict(error)) return { duplicate: true, email };
        throw error;
      }
      return { duplicate: false, email };
    },

    async suppressed(addresses, tenant) {
      const lower = [...new Set(addresses.map((address) => address.toLowerCase()))];
      if (!lower.length) return [];
      const found = new Set<string>();
      for (const slice of slices(lower, MAX_PARAMS)) {
        const rows: Row[] = await db
          .select({ address: S.address })
          .from(S)
          .where(and(inArray(S.address, slice), appliesTo(tenant)));
        for (const row of rows) found.add(row.address);
      }
      return [...found];
    },

    async suppress({ address, tenant, reason }) {
      const lower = address.toLowerCase();
      const where = and(eq(S.address, lower), tenantIs(S.tenant, tenant));
      // Checked first: a unique index treats two app-wide (NULL tenant) rows as distinct.
      if (await one(db.select().from(S).where(where))) return;
      try {
        await db.insert(S).values({ address: lower, tenant: tenant ?? null, reason });
      } catch (error) {
        if (!isConflict(error)) throw error;
      }
    },

    async unsuppress(address, tenant) {
      await db
        .delete(S)
        .where(and(eq(S.address, address.toLowerCase()), tenantIs(S.tenant, tenant)));
    },

    async preferences({ addresses, category, tenant }) {
      const lower = [...new Set(addresses.map((address) => address.toLowerCase()))];
      const found: Preference[] = [];
      for (const slice of slices(lower, MAX_PARAMS)) {
        const rows: Row[] = await db
          .select()
          .from(P)
          .where(
            and(
              inArray(P.address, slice),
              category !== undefined ? eq(P.category, category) : undefined,
              appliesTo(tenant || undefined, P.tenant),
            ),
          );
        found.push(...rows.map(toPreference));
      }
      return found;
    },

    async setPreference({ address, tenant: given, category, subscribed }) {
      const lower = address.toLowerCase();
      const tenant = given || undefined;
      const where = and(eq(P.address, lower), tenantIs(P.tenant, tenant), eq(P.category, category));
      const updatedAt = new Date();
      // Looked up first, like suppressions. A unique index lets two app-wide (NULL) rows in when
      // two first writes meet: every matching row is updated, so a duplicate never disagrees.
      const replace = async () => {
        const found = await one(db.select({ id: P.id }).from(P).where(where));
        if (found) await db.update(P).set({ subscribed, updatedAt }).where(where);
        return Boolean(found);
      };
      if (await replace()) return;
      try {
        await db
          .insert(P)
          .values({ address: lower, tenant: tenant ?? null, category, subscribed, updatedAt });
      } catch (error) {
        // Created at the same moment by another request: replace that one.
        if (!isConflict(error) || !(await replace())) throw error;
      }
    },

    async stats(query) {
      // shortcut: aggregation in memory, move to an SQL groupBy once an app passes ~100,000 recipients per period.
      const where = and(
        gte(E.createdAt, query.from),
        lt(E.createdAt, query.to),
        query.tenant !== undefined ? eq(E.tenant, query.tenant) : undefined,
      );
      const rows: Row[] = await db.select().from(E).where(where);
      // One query for every recipient of the period: a list of ids could pass the driver's limit.
      const recipients: Row[] = rows.length
        ? await db
            .select()
            .from(R)
            .where(inArray(R.emailId, db.select({ id: E.id }).from(E).where(where)))
        : [];
      return aggregateStats(await withRecipients(rows, recipients), query);
    },

    emails: {
      async list(filter = {}) {
        const rows = await db
          .select()
          .from(E)
          .where(emailWhere(filter))
          .orderBy(...newestFirst)
          .limit(limitOf(filter.limit));
        return withRecipients(rows);
      },
      async get(id) {
        const row = await one(db.select().from(E).where(eq(E.id, id)));
        if (!row) return null;
        const events: Row[] = await db
          .select()
          .from(V)
          .where(eq(V.emailId, id))
          .orderBy(asc(V.occurredAt));
        const [email] = await withRecipients([row]);
        return email ? { ...email, events: events.map(toEvent) } : null;
      },
    },

    async failures(query = {}) {
      const rows = await db
        .select()
        .from(E)
        .where(
          and(
            query.tenant !== undefined ? eq(E.tenant, query.tenant) : undefined,
            or(
              eq(E.status, "failed"),
              emailsWhereRecipient(inArray(R.status, ["failed", "bounced"])),
            ),
          ),
        )
        .orderBy(...newestFirst)
        .limit(limitOf(query.limit));
      return withRecipients(rows);
    },

    async recipient(address, tenant) {
      const lower = address.toLowerCase();
      const scope = (column: Any) => (tenant === undefined ? undefined : appliesTo(tenant, column));
      const [rows, suppressions, preferences] = await Promise.all([
        db
          .select()
          .from(E)
          .where(emailWhere({ address: lower, ...(tenant !== undefined ? { tenant } : {}) }))
          .orderBy(...newestFirst)
          // shortcut: the 200 latest emails of the address, add paging when an admin needs more.
          .limit(MAX_LIMIT),
        db
          .select()
          .from(S)
          .where(and(eq(S.address, lower), scope(S.tenant)))
          .orderBy(asc(S.createdAt)),
        db
          .select()
          .from(P)
          .where(and(eq(P.address, lower), scope(P.tenant)))
          .orderBy(asc(P.category)),
      ]);
      return {
        emails: await withRecipients(rows),
        suppressions: (suppressions as Row[]).map(toSuppression),
        preferences: (preferences as Row[]).map(toPreference),
      };
    },

    async purge(before) {
      // Deleted by hand, not by ON DELETE CASCADE: SQLite enforces foreign keys only on request.
      const done = and(lt(E.createdAt, before), ne(E.status, "queued"));
      const old = db.select({ id: E.id }).from(E).where(done);
      const [{ n }] = await db.select({ n: count() }).from(E).where(done);
      await db.delete(V).where(or(lt(V.occurredAt, before), inArray(V.emailId, old)));
      await db.delete(R).where(inArray(R.emailId, old));
      await db.delete(E).where(done);
      return n;
    },
  };
}
