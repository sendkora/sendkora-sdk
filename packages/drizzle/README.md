# @sendkora/drizzle

The Drizzle store for [`@sendkora/core`](../core): the email log, the webhook events, the
suppressions and the stats, in your own database. PostgreSQL, MySQL (and MariaDB) and SQLite
(and libSQL, Turso, D1), one entry point each.

## Install

```sh
bun add @sendkora/core @sendkora/drizzle
```

`drizzle-orm` 0.40 or later is a peer dependency: your app already has it.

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

The columns are the same as in `@sendkora/prisma`, so an app can move from one to the other
without touching its data. Email bodies are never stored.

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
recipients and events older than that; suppressions stay.

## License

MIT
