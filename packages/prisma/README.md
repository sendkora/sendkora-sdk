# @sendkora/prisma

The Prisma store for [`@sendkora/core`](../core): the email log, the webhook events, the
suppressions and the stats, in your own database. PostgreSQL, MySQL and SQLite.

## Install

```sh
bun add @sendkora/core @sendkora/prisma
```

## 1. Add the models

Copy the five models of [`schema.prisma`](schema.prisma) (also at
`node_modules/@sendkora/prisma/schema.prisma`) into your own schema, then migrate:

```sh
bunx prisma migrate dev --name sendkora
```

| Model                 | Table                   | Holds                                                         |
| --------------------- | ----------------------- | ------------------------------------------------------------- |
| `SendkoraEmail`       | `sendkora_emails`       | One row per send: sender, subject, kind, tags, provider       |
| `SendkoraRecipient`   | `sendkora_recipients`   | One row per address of a send, with its status and dates      |
| `SendkoraEvent`       | `sendkora_events`       | Each webhook event once (its `dedupeKey` is the key)          |
| `SendkoraSuppression` | `sendkora_suppressions` | Addresses that must not receive email, app-wide or per tenant |
| `SendkoraPreference`  | `sendkora_preferences`  | Each person's choice per category, app-wide or per tenant     |

Email bodies are never stored. On MySQL, add `@db.Text` to `subject`, `error` and `reason`, and `@db.VarChar(512)` to
`dedupeKey`; on
SQLite, Prisma 6.2 or later is needed for the `Json` column.

## 2. Pass the store

```ts
import { createSendkora } from "@sendkora/core";
import { prismaStore } from "@sendkora/prisma";
import { db } from "./db"; // your PrismaClient

export const store = prismaStore(db);
export const mail = createSendkora({ providers, routes, store });
```

`prismaStore` depends on no Prisma package: it uses the client you generated.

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
