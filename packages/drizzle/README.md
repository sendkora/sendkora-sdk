# @sendkora/drizzle

The Drizzle store for [`@sendkora/core`](../core): the email log, the webhook events, the
suppressions and the stats, in your own database. PostgreSQL, MySQL (and MariaDB) and SQLite
(and libSQL, Turso, D1), one entry point each.

## Install

```sh
bun add @sendkora/core @sendkora/drizzle
```

`drizzle-orm` 0.40 to 0.45 is a peer dependency: your app already has it.

## 1. Add the tables

Export Sendkora's tables from your Drizzle schema, from the entry point of your database, then
generate and run the migration as usual:

```ts
// src/db/schema.ts
export * from "@sendkora/drizzle/pg"; // or /mysql, /sqlite
```

```sh
bunx drizzle-kit generate
bunx drizzle-kit migrate
```

| Table                   | Export                 | Holds                                                         |
| ----------------------- | ---------------------- | ------------------------------------------------------------- |
| `sendkora_emails`       | `sendkoraEmails`       | One row per send: sender, subject, kind, tags, provider       |
| `sendkora_recipients`   | `sendkoraRecipients`   | One row per address of a send, with its status and dates      |
| `sendkora_events`       | `sendkoraEvents`       | Each webhook event once (its `dedupe_key` is the key)         |
| `sendkora_suppressions` | `sendkoraSuppressions` | Addresses that must not receive email, app-wide or per tenant |
| `sendkora_preferences`  | `sendkoraPreferences`  | Each person's choice per category, app-wide or per tenant     |

Email bodies are never stored.

### Coming from `@sendkora/prisma`

The tables and columns have the same names, but the two tools do not create them identically:
moving an existing database needs a migration, not just a new store.

- **SQLite:** Drizzle stores dates as milliseconds, Prisma 7 as ISO text. Convert the date
  columns first, or date filters, stats and purge miss the old rows.
- **PostgreSQL:** Drizzle uses `timestamptz(3)`. Prisma's default `timestamp(3)` columns must be
  converted (`ALTER COLUMN … TYPE timestamptz(3) USING … AT TIME ZONE 'UTC'`).
- **Every database:** constraint names and MySQL column lengths differ. Let `drizzle-kit
  generate` produce the changes against your database and review them before you run them.

## 2. Pass the store

```ts
import { createSendkora } from "@sendkora/core";
import { drizzleStore } from "@sendkora/drizzle/pg"; // the same entry point as your tables
import { db } from "./db"; // your drizzle() instance

export const store = drizzleStore(db);
export const mail = createSendkora({ providers, routes, store });
```

## 3. Read it from your admin

```ts
await store.stats({ from, to, groupBy: "day" });
await store.emails.list({ tenant, status: "failed" });
await store.emails.get(id);
await store.recipient("awa@example.com");
```

Stats are computed in memory from the emails of the period: fine up to about 100,000 recipients
per query.

## 4. Purge the log

Call `mail.purge({ retentionDays: 30 })` once a day (a cron job, a queue). It deletes the emails,
recipients and events older than that; suppressions and preferences stay.

## License

MIT
