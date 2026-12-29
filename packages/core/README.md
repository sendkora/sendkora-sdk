# @sendkora/core

Send email from TypeScript servers through ZeptoMail, Amazon SES, Emailit, Brevo, Mailgun, Resend or
any SMTP server. Routes try providers in order and fail over when one refuses or goes down. Webhooks
are verified and recorded once, and in development every email lands in Mailpit.

- Resend-shaped API: `send()` takes the same fields and returns `{ data, error }`.
- One entry point per provider: your app loads only the ones it imports.
- No provider SDK: `fetch` and Web Crypto only (SMTP needs Node, and `nodemailer`).
- Your own database keeps the log, the suppressions and the stats (`@sendkora/prisma` or
  `@sendkora/drizzle`).

## Install

```sh
bun add @sendkora/core
# or: npm install @sendkora/core
```

Add the optional dependency of each feature you use:

| You use                       | Also install                              |
| ----------------------------- | ----------------------------------------- |
| The `react` field             | `react-email`                             |
| Amazon SES                    | `aws4fetch`                               |
| SMTP                          | `nodemailer`                              |
| A database for the log, stats | `@sendkora/prisma` or `@sendkora/drizzle` |
| The queue on PostgreSQL       | `pg-boss` (12.42 or later, Node 22.12+)   |

## Quick start

```tsx
import { createSendkora } from "@sendkora/core";
import { smtp } from "@sendkora/core/smtp";
import { zeptomail } from "@sendkora/core/zeptomail";
import { emailit } from "@sendkora/core/emailit";
import { prismaStore } from "@sendkora/prisma";
import { db } from "./db";

export const mail = createSendkora({
  providers: [
    zeptomail({
      apiKey: process.env.ZEPTOMAIL_API_KEY!,
      webhookSecret: process.env.ZEPTOMAIL_WEBHOOK_SECRET,
    }),
    emailit({
      apiKey: process.env.EMAILIT_API_KEY!,
      webhookSecret: process.env.EMAILIT_WEBHOOK_SECRET,
    }),
    smtp({ url: process.env.SMTP_URL! }),
  ],
  routes: {
    transactional: { providers: ["zeptomail", "smtp"], retries: 2 },
    marketing: { providers: ["emailit"] },
  },
  store: prismaStore(db), // optional: without a store nothing is recorded
});

const { data, error } = await mail.send({
  from: "Acme <no-reply@acme.com>",
  to: "awa@example.com",
  subject: "Your code",
  react: <VerifyEmail code="482913" />, // or html / text
});
```

## Sending

`send()` takes Resend's fields: `from`, `to`, `cc`, `bcc`, `replyTo`, `subject`, `html`, `text`,
`react`, `headers`, `attachments` (`{ filename, content, contentType?, contentId? }`, content as
bytes or base64) and `tags` (`{ name, value }`). Sendkora adds:

| Field            | What it does                                                            |
| ---------------- | ----------------------------------------------------------------------- |
| `kind`           | `"transactional"` (default) or `"marketing"`: picks the route           |
| `category`       | The notification category: preferences, stats (see below)               |
| `idempotencyKey` | The same key sends once; a retried call returns the first result (1)    |
| `tenant`         | Your customer, in a multi-tenant app: suppressions and stats per tenant |
| `scheduledAt`    | A `Date`, or ISO 8601 with its time zone: not before then (2)           |

`contentId` shows an attachment inside the email (`<img src="cid:…">`). Keep it for a picture made for
that one email, like a ticket's QR code. The logo, and any picture every email shares, goes by its
address: attached, it travels in every email, mail apps list it as a file, and the providers that
cannot send inline images are skipped.

(1) Needs a store. A call whose first try failed sends again. Without a [queue](#queue), two
calls running at the same time with the same key can both send; with one, a single email leaves.

(2) Needs a [queue](#queue).

`send()` never throws for a failed send. It returns `{ data, error }`:

- `data`: `{ id, status: "sent" | "skipped" | "queued", provider?, skipped }`. `skipped` lists the
  addresses left out, each with its `reason`: `suppressed`, `preference` (the person turned
  the category off), or `no_recipient` for a cc or bcc when nobody is left in `to`. Then the email is not sent and `status` is `"skipped"`.
- `error`: `{ name, message, statusCode }`, without any secret. `name` is `validation_error`,
  `no_provider`, `provider_error`, `mailpit_unavailable`, `missing_dependency`,
  `queue_unavailable` or `internal_error`.

Only an invalid configuration throws, from `createSendkora()` (`SendkoraConfigError`).

A marketing email has exactly one recipient: each person gets their own copy.

### Routes and failover

Each kind of email has a route: its providers, in order. A temporary error (network, rate limit,
5xx) retries the same provider after `retryDelays` seconds (`[1, 2, 4]` by default), up to
`retries` times (2 by default). A permanent error (refused, bad key) moves to the next provider.
A provider that cannot send the message (an inline image, too many recipients, the wrong kind) is
skipped. If no provider of the route can send it, nothing is sent and `error.name` is
`no_provider`.

## Queue

Without a queue, `send()` calls the provider and answers with the result: if every provider is
down, or if the process stops in the middle, the email is lost. With a `queue`, `send()` checks
the email, records it and answers `status: "queued"`; a worker sends it, and tries again for
about two and a half hours when every provider is down.

On PostgreSQL, with [pg-boss](https://github.com/timgit/pg-boss), there is no other service to run:

```ts
import { createSendkora } from "@sendkora/core";
import { pgBossQueue } from "@sendkora/core/pg-boss";
import { PgBoss } from "pg-boss";

export const boss = new PgBoss({
  connectionString: process.env.DATABASE_URL!,
  maintenanceIntervalSeconds: 3600, // deletes the finished jobs every hour, not every day
});
boss.on("error", console.error);
await boss.start(); // creates its tables in the "pgboss" schema

export const queue = pgBossQueue(boss);
export const mail = createSendkora({ providers, routes, store, queue }); // a store is required
```

```ts
// worker.ts: its own process, or the server itself for a small app
import { boss, mail, queue } from "./mail";

await queue.work(mail.processJob);
// Finishes the emails being sent (30 seconds at most), then stops.
process.on("SIGTERM", () => boss.stop().finally(() => process.exit(0)));
```

- **A pass** tries the whole route, with its short retries and its failover. If a provider was only
  down, the next passes come 1 minute, 5 minutes, 30 minutes and 2 hours later. When every provider
  refuses for good, the email fails at once.
- **When the queue is down**, `send()` answers `queue_unavailable`: call it again later. With an
  `idempotencyKey`, the email stays `queued` in the store, with the error, until that call.
- **The result** is in the store, not in the answer of `send()`: `store.emails.get(id)`,
  `store.emails.list({ status: "queued" })`, `store.failures()`. An email that failed is also
  logged through `logger`.
- **Unsubscribes and suppressions** are read again when the email leaves: a person who
  unsubscribed while it waited does not receive it.
- **`scheduledAt`** holds an email until its date: `send({ ..., scheduledAt: "2027-01-31T09:00:00Z" })`.
  A past date goes out now. There is no `cancel()` yet. The log dates an email from the call to
  `send()`, and `purge()` counts from there.
- **Twice, rarely:** if a worker is killed, or loses the database for good, between the provider's
  answer and the store, the email can be sent again. Losing it would be worse. The emails a killed worker held go out about 2 minutes
  later, from another worker or after the restart.
- **Bodies wait in the queue**, with the codes and links they hold, until the email leaves; pg-boss
  deletes a job within about two hours after it ends, with the `maintenanceIntervalSeconds` above
  (a day without it). The log still never holds a body.
- Development mode goes through the queue to Mailpit, so the worker must run. Test mode does not
  use the queue: emails are in `mail.outbox` at once, with their `scheduledAt`.

`pgBossQueue(boss, { name, concurrency })` names the pg-boss queue (`sendkora-send`) and sets how
many emails one worker sends at the same time (5). **Two apps on one database need two names:** they
share the `pgboss` schema, and a worker cannot send the emails of another app.

### Another queue

Any queue that takes JSON works. `add()` must resolve once the job is safe, ignore an `id` it
already has, and the queue must give a job to one worker at a time, and again if `processJob()`
throws. With BullMQ (`bullmq` and `ioredis`):

```ts
// Without the offline queue, send() answers at once when Redis is down, instead of waiting for it.
const jobs = new Queue("email", { connection: { ...connection, enableOfflineQueue: false } });
await jobs.waitUntilReady();
const mail = createSendkora({
  providers,
  routes,
  store,
  queue: {
    async add(job, { id, delaySeconds }) {
      await jobs.add("send", job, {
        jobId: id,
        delay: delaySeconds * 1000,
        attempts: 10,
        backoff: { type: "exponential", delay: 30_000 },
        removeOnComplete: { age: 3600 },
        removeOnFail: { age: 3600 },
      });
    },
  },
});
// By default, BullMQ drops a job whose worker was killed twice.
new Worker("email", (job) => mail.processJob(job.data), { connection, maxStalledCount: 10 });
```

A job carries the attachments: check the size limit of your queue (128 KB on Cloudflare Queues). If
jobs reach your app by HTTP, check that the request comes from your queue before `processJob()`.

## Modes

`mode` comes from the option, else from `NODE_ENV`. If neither is set, `createSendkora()` throws:
Sendkora never guesses whether to send real emails.

| Mode          | Where emails go                                                                                                       |
| ------------- | --------------------------------------------------------------------------------------------------------------------- |
| `production`  | To the providers of the route                                                                                         |
| `development` | All to [Mailpit](https://mailpit.axllent.org), whatever the providers; each one shows its route in `X-Sendkora-Route` |
| `test`        | To `mail.outbox`, in memory: no network, no Mailpit                                                                   |

In development, if Mailpit does not answer, `send()` returns `mailpit_unavailable` and never falls
back to a real provider. Start it with
`docker run -d -p 8025:8025 -p 1025:1025 axllent/mailpit`, or set `mailpit: { url }`.

## Providers

| Provider   | Import                     | Kinds         | Needs        | Events by webhook                                 |
| ---------- | -------------------------- | ------------- | ------------ | ------------------------------------------------- |
| ZeptoMail  | `@sendkora/core/zeptomail` | transactional |              | Bounces, complaints                               |
| Amazon SES | `@sendkora/core/ses`       | both          | `aws4fetch`  | All, through SNS                                  |
| Emailit    | `@sendkora/core/emailit`   | both          |              | Deliveries, delays, bounces, complaints, failures |
| Brevo      | `@sendkora/core/brevo`     | both          |              | All                                               |
| Mailgun    | `@sendkora/core/mailgun`   | both          |              | All                                               |
| Resend     | `@sendkora/core/resend`    | both          |              | All                                               |
| SMTP       | `@sendkora/core/smtp`      | both          | `nodemailer` | None                                              |
| Test       | `@sendkora/core/test`      | both          |              | The ones you post                                 |

```ts
zeptomail({ apiKey, webhookSecret?, host? }) // host: the one on your API page (api.zeptomail.eu, cpaas.zoho.com…)
ses({ region, accessKeyId, secretAccessKey, sessionToken?, configurationSet?, topicArn?, useTenants? })
emailit({ apiKey, webhookSecret? })
brevo({ apiKey, webhookSecret? })
mailgun({ apiKey, domain, region?: "us" | "eu", webhookSigningKey? })
resend({ apiKey, webhookSecret? }) // mail.domains needs a key with full access
smtp({ url: "smtps://user:pass@smtp.example.com" }, { requireTLS? })
smtp({ host, port, secure?, auth? })
```

Each takes a `name` (to use two accounts of one provider) and a `fetch` (for tests). Brevo has no
Content-ID field, so a route skips it for emails with inline images.

### Your own provider

```ts
import { defineProvider, ProviderError } from "@sendkora/core";

export const myProvider = defineProvider({
  name: "mine",
  kinds: ["transactional"],
  capabilities: {
    attachments: true,
    inlineImages: false,
    customHeaders: true,
    multipleReplyTo: false,
    maxRecipients: 50,
  },
  secrets: [process.env.MINE_KEY!], // masked in every error
  async send(message) {
    const response = await fetch("https://api.example.com/send", {
      method: "POST",
      body: JSON.stringify(message),
    });
    if (!response.ok) throw new ProviderError("mine_failed", "Refused", response.status >= 500);
    return { providerMessageId: (await response.json()).id };
  },
});
```

The third argument of `ProviderError` says whether the error is temporary (retry) or not (next
provider).

## Webhooks

`mail.webhooks.handle(request)` takes a standard `Request` and returns a `Response`. It finds the
provider from the path (`/webhooks/<name>`) or `?provider=<name>`, checks the signature (401 when
it is missing or wrong), records each event once, and suppresses an address after a hard bounce
or a complaint. `onEvent` is called once for each new event, never for a duplicate. If it
throws, the error is logged through `logger` and the webhook still answers 200: the provider
does not send it again. When the store fails, the webhook answers 500 and the provider retries.

```ts
// Next.js: app/api/webhooks/[provider]/route.ts
export const POST = (request: Request) => mail.webhooks.handle(request);

// Elysia: the raw body is needed to check the signature
app.post("/api/webhooks/:provider", ({ request }) => mail.webhooks.handle(request), {
  parse: "none",
});

// TanStack Start: src/routes/api/webhooks/$provider.ts
export const Route = createFileRoute("/api/webhooks/$provider")({
  server: { handlers: { POST: ({ request }) => mail.webhooks.handle(request) } },
});
```

Then point each provider at `https://your-app.com/api/webhooks/<name>`:

| Provider   | Set up                                                                                                                                                                                                             |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| ZeptoMail  | Press "Verify", then set an Authentication Key on the Agent and use it as `webhookSecret`. Or add the header `x-sendkora-webhook-key: <webhookSecret>` to the webhook                                              |
| Amazon SES | Configuration set → event destination → SNS topic → HTTPS subscription to the webhook; pass `topicArn`. The subscription is confirmed by Sendkora, and only that topic is accepted. Leave raw message delivery off |
| Emailit    | Use the webhook's signing secret as `webhookSecret`                                                                                                                                                                |
| Brevo      | Create the webhook with `auth: { type: "bearer", token: <webhookSecret> }`                                                                                                                                         |
| Mailgun    | Pass the HTTP webhook signing key as `webhookSigningKey`                                                                                                                                                           |
| Resend     | Use the webhook's signing secret (`whsec_…`) as `webhookSecret`, and select the `email.*` events                                                                                                                   |

ZeptoMail's "Verify" button calls the address before any key exists. An unsigned call therefore
gets a 200 there, and a warning in your logs; nothing in it is recorded.

Event types: `sent`, `delivered`, `delayed`, `soft_bounced`, `bounced`, `complained`, `failed`,
`opened`, `clicked`, `unsubscribed`. Open and click tracking stays off at ZeptoMail, Emailit and
Mailgun; at Resend, it is a setting of the domain, off by default.

## Domains

```ts
const setup = await mail.domains.add("acme.com");
// setup.providers: the DNS records each provider of the routes wants, setup.dmarc: a starting policy
const verified = await mail.domains.verify(setup); // { ses: true, mailgun: false }
```

`add()` declares the domain at every provider of the routes that can do it by API (SES, Emailit,
Brevo, Mailgun, Resend) and reads it back if it exists. ZeptoMail domains are set up in its console.

## Store, stats and retention

With a `store`, Sendkora records each email and its recipients (never the body), applies the
webhook events, keeps the suppressions and the idempotency keys, and answers your admin pages:

```ts
const store = prismaStore(db);
await store.stats({ from, to, groupBy: "day" }); // also "kind", "category", "provider", "tag"
await store.emails.list({ status: "failed", limit: 50 });
await store.emails.get(id); // with its event timeline
await store.failures();
await store.recipient("awa@example.com"); // emails, suppressions and preferences
await store.unsuppress("awa@example.com");
await mail.purge({ retentionDays: 30 }); // call it daily: suppressions, preferences and queued emails stay
```

Stats count recipients: `sent`, `delivered`, `bounced`, `complained`, `failed`, `opened`,
`clicked`, and their rates. `memoryStore()` keeps everything in memory, for tests. To write
another store, run `runStoreContract(() => myStore())` from `@sendkora/core/testing`.

## Preferences and unsubscribe

Declare your notification categories and your unsubscribe page; a store is required, since
each person's choices live there:

```ts
const mail = createSendkora({
  providers,
  routes,
  store,
  preferences: {
    categories: [
      { id: "security", kind: "transactional", required: true }, // always sent
      { id: "product-news", kind: "marketing" }, // sent unless turned off (never required)
      { id: "digest", kind: "marketing", default: false }, // opt-in
    ],
    unsubscribeUrl: "https://app.example.com/unsubscribe", // https in production
    secret: process.env.SENDKORA_UNSUBSCRIBE_SECRET, // 32 characters at least
  },
});

await mail.send({ from, to, subject, react, category: "product-news" }); // kind comes from the category
```

- A recipient who turned the category off is left out: `skipped: [{ address, reason:
  "preference" }]`. A `required` category is always sent. A choice made for a `tenant` wins
  over the app-wide one.
- With `preferences`, a marketing email needs a declared category. It gets the one-click
  unsubscribe headers (`List-Unsubscribe` and `List-Unsubscribe-Post`, RFC 8058) that Gmail and
  Yahoo ask of bulk senders, with a link signed by `secret`.
- Put the same link in the email's footer: `await mail.preferences.url({ address, category,
  tenant })`, or `unsubscribeUrl` in `@sendkora/templates`.
- An `unsubscribed` webhook event (Brevo, Mailgun) turns off the email's category.

Your unsubscribe page reads the link's `token`:

```ts
// GET /unsubscribe?token=…: show the page (for example with @sendkora/react)
const state = await mail.preferences.get(token); // null for a forged or broken link
// POST /unsubscribe?token=…: a mail app's one-click request, or the page's form
export const POST = (request: Request) => mail.preferences.handle(request);
```

`handle()` answers a one-click request (body `List-Unsubscribe=One-Click`) with 200, and saves a
form (`category` lists the categories shown, `subscribed` the ticked ones) before redirecting to
`unsubscribeUrl` with `saved=1`, or to `handle(request, { redirectTo: "/settings/emails" })`. Any
other POST gets a 400. `mail.preferences.update(token, changes)` saves from your own code. A
visit alone changes nothing: mail scanners open links. Links do not expire; to change the secret
without breaking them, pass `secret: [newSecret, oldSecret]`.

## Testing your app

```ts
const mail = createSendkora({ mode: "test", providers: [ses(config)], routes });
await signUp("awa@example.com");
expect(mail.outbox[0]?.subject).toBe("Your code");
expect(mail.outbox[0]?.route).toEqual(["ses"]);
```

In test mode `send()` makes no network call and answers like production: `no_provider` when no
provider of the route can send the email. `mail.domains` still calls the provider.

`testProvider()` from `@sendkora/core/test` keeps what it sends in `sent` and fails on demand, to
test failover in production mode.

## Security

- Keys never appear in an error, a log or an event: they are replaced with `[redacted]`.
- Webhooks without a valid signature are refused. SES accepts only the configured SNS topic,
  with a certificate from `sns.<region>.amazonaws.com`.
- The store never holds the body of an email. With a queue, the body waits in the queue until the
  email leaves.
- Importing `@sendkora/core` in a browser bundle throws: it runs on servers only.
- SMTP requires STARTTLS on a plain port unless you pass `requireTLS: false`. The SMTP host is
  trusted configuration: if your users can type it, check it yourself.

## License

MIT
