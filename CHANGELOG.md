# Changelog

## 0.4.2: Resend, phones and Outlook (2026-12-29)

`@sendkora/core`, `@sendkora/templates` and `@sendkora/cli` move to 0.4.2.

### @sendkora/core

- New provider: `resend({ apiKey, webhookSecret? })`, from `@sendkora/core/resend`, with its signed
  webhooks and its domains. An app on Resend can move to Sendkora with the same account and domain, then
  put another provider behind it ([guide](docs/migration/resend.md)). Built from its documentation and
  checked with simulated answers, not with a real account.
- ZeptoMail webhooks signed with the Agent's Authentication Key are accepted
  ([#7](https://github.com/sendkora/sendkora-sdk/issues/7)). Their signature arrives URL-encoded: every
  one was refused with a 401, and its bounces and complaints were lost.
- The webhook can be added in ZeptoMail's console. Its "Verify" button sends an unsigned request that
  must get a 200, and it got a 401. An unsigned call to ZeptoMail's address now gets a 200 and a
  warning in your logs; nothing in it is read. A wrong key or signature still gets a 401.
- ZeptoMail's complaints are also read under the name `fbl_complaint`, and its new "Delivered" event as
  `delivered`. Zoho documents neither name: look at the first ones in your store.
- `isWebhookProbe(headers)`, optional, on a provider you write: true for such a check of the address.

### @sendkora/templates

Needs `react-email` 6.9.5 or later.

- **Phones.** A code always stays on one line: a long one gets smaller. The text beside the logo goes
  under it instead of being squeezed, a button takes the whole width, and nothing is wider than a
  320 px screen, even in the apps that ignore phone rules. The CI checks it in a browser.
- **Outlook for Windows.** The logo no longer shows twice, the text has your font instead of Times New
  Roman, and what was centred, spaced or drawn (the lines, the panel of `ticket`, the initials of a
  team) is again.
- In `ticket`, a code still shows in groups of three but is copied without a space.
- The example emails score 93.8 to 96.7% in Mailpit's HTML check, instead of 86.5 to 93.9%
  ([#8](https://github.com/sendkora/sendkora-sdk/issues/8)). The README has the table; the CI refuses a
  model that drops below its minimum.
- `Fallback` without `align` follows the text around it. It was always on the left.
- The logo, and any picture every email shares, is a PNG your app serves: attached, even inline, it
  travels in every email, mail apps list it as a file, and a route skips the providers that cannot
  send inline images. `defineTheme()` accepts `http://localhost` for `logo.src` and `logo.srcDark`, so
  the logo shows in Mailpit while developing; everything else still needs https.
- `codeStyle(code, { size, spacing, room })` is exported, for the code of a model of your own.
- **A model you copied keeps its own styles.** To get all this, copy it again
  (`sendkora add <id> --force`) and make your changes once more.

### @sendkora/cli

- `sendkora preview` prints the HTML check score of each email, and what costs the most.
- `sendkora doctor` opens the logo's address: it warns when it does not answer or is local, and
  refuses an SVG or a page that is not an image.

## 0.4.1 (2026-12-22)

Only `@sendkora/core` changes.

- `zeptomail({ host })` accepts the hosts of Zoho CPaaS (`cpaas.zoho.com` and its regions), which
  serve the same API. They were refused with `zeptomail_auth_failed`.

## 0.4.0: the queue (2026-12-22)

Every package moves to 0.4.0. No migration: the tables do not change.

**Breaking:**

- A `Store` of your own needs `updateQueued()`, `saveEmail()` must reject an id that exists,
  `findIdempotent()` must return the latest email of a key, and `purge()` must keep emails still
  `queued`. `runStoreContract` checks the four.
- `StoredEmail.status`, `RecipientStatus` and `SendData.status` can be `"queued"` (only with a
  `queue`), and `error.name` can be `"queue_unavailable"`.

### @sendkora/core

- `createSendkora({ queue })`: `send()` records the email, puts it in the queue and answers
  `status: "queued"`; `mail.processJob(job)` sends it from a worker. A pass tries the whole route;
  when every provider is down, new passes come after 1 minute, 5 minutes, 30 minutes and 2 hours.
- `@sendkora/core/pg-boss`: `pgBossQueue(boss)` keeps the jobs in PostgreSQL (pg-boss 12.42 or later).
  Any other queue: write `add(job, { id, delaySeconds })`.
- `send({ scheduledAt })`: a `Date` or ISO 8601 with its time zone; needs a `queue`.
- Suppressions and preferences are read again when a queued email leaves.
- With a queue, two calls at the same moment with one `idempotencyKey` send one email.
- `memoryStore()`: `findIdempotent()` returns the latest email of a key, as the database stores do.
  It returned the first one: after a failure then a success, a third call sent again.

### @sendkora/prisma and @sendkora/drizzle

- `updateQueued()`; `purge()` keeps queued emails.

## 0.3.0: preferences and unsubscribe (2026-12-21)

Every package moves to 0.3.0; `@sendkora/react` is new.

**Breaking:**

- The stores have a fifth table, `sendkora_preferences` (Prisma: copy the `SendkoraPreference`
  model; Drizzle: `drizzle-kit generate` picks up `sendkoraPreferences`). Run the migration even
  without `preferences`: `store.recipient()` reads the table.
- A `Store` of your own needs `preferences()` and `setPreference()`, and `recipient()` returns
  `preferences` too.
- `SkippedRecipient.reason` can be `"preference"`.

### @sendkora/core

- `createSendkora({ preferences: { categories, unsubscribeUrl, secret } })`: notification
  categories (`required`, `default: false` for opt-in), a store is required.
- `send({ category })`: an unknown category is a validation error; the category gives the
  `kind`. A recipient who turned the category off is skipped with the reason `preference`; a
  tenant's choice wins over the app-wide one. With `preferences`, a marketing email needs a
  category.
- Marketing emails carry `List-Unsubscribe` and `List-Unsubscribe-Post` (RFC 8058, one click),
  with a link signed with HMAC-SHA-256. Links do not expire; `secret: [new, old]` rotates the
  secret without breaking them. A marketing category cannot be `required`.
- `mail.preferences`: `url()`, `get(token)`, `update(token, changes)` and `handle(request)` for
  the unsubscribe page (one-click POST, or the page's form then a redirect to `unsubscribeUrl` or
  `redirectTo`).
- An `unsubscribed` webhook event (Brevo, Mailgun) turns off the email's category, once: a
  retried webhook does not undo a later resubscribe.
- `Store` gains `preferences()` and `setPreference()`; `recipient()` also returns the
  preferences; `purge()` keeps them. `runStoreContract` checks them.
- Production warns when a marketing route runs without `preferences`.

### @sendkora/prisma and @sendkora/drizzle

- The `sendkora_preferences` table: one row per address, tenant and category.

### @sendkora/templates

- `unsubscribeUrl` in the options of each email adds an unsubscribe link to the footer of the
  five models ("Unsubscribe", "Se désinscrire").

### @sendkora/react

- `PreferenceCenter` and `Unsubscribe`: forms that post to the page and work without
  JavaScript, English and French, colours from the page, from 320 px wide.

## 0.2.0: @sendkora/drizzle (2026-12-21)

`@sendkora/drizzle` joins the 0.2.0 packages; the others do not change.

- The four Sendkora tables for PostgreSQL, MySQL (and MariaDB) and SQLite, at
  `@sendkora/drizzle/pg`, `/mysql` and `/sqlite`: export them from the app's schema and
  drizzle-kit creates them. Same table and column names as `@sendkora/prisma`; moving an
  existing database from one to the other needs a migration (see the README).
- `drizzleStore(db)`: the same `Store` as Prisma's, with the rules from `@sendkora/core`. Tested
  on SQLite, PostgreSQL (PGlite), MySQL 8.4 and MariaDB 11.4 with the shared store contract.
- No query binds more than 90 parameters, so Cloudflare D1 (100 at most) takes sends to 50
  recipients and an address with 200 emails.

## 0.2.0 (2026-12-19)

Two new packages, `@sendkora/templates` and `@sendkora/cli`; `@sendkora/core` and
`@sendkora/prisma` move to 0.2.0 with them.

### @sendkora/templates

- Five email layouts, each picked by its id: `letter`, `card`, `ticket`, `console`, `editorial`.
- Five ready contents (verification code, magic link, password reset, invitation, welcome) and a
  free one, in English and French, with `copy` to change any text.
- `createEmails(config)` and `defineConfig()`: the theme (name and brand colour at least) gives
  the button text, dark-mode colours and tint, checked for contrast. No theme is an error, so an
  app's email never carries the Sendkora brand.
- Tables only, light and dark mode, a plain-text version and a fallback link under every button.
- `catalog` lists the models and contents for agents; `Shell`, `Logo`, `Fallback` and `palette`
  build your own model.

### @sendkora/cli

- `sendkora templates [--json]`, `use <id>` (writes `sendkora.config.ts` with the colours, radius
  and fonts read from the app's CSS), `add <id>` (copies a model into the app), `preview` (every
  content to Mailpit) and `doctor`.

### @sendkora/core

- The `react` field renders with `react-email` 6 (the single package) when
  `@react-email/render` is not installed.

### Gallery

- A static gallery of every model with every content, light and dark, on GitHub Pages; the README
  images come from it.

## 0.1.0 (2026-12-19)

First release of `@sendkora/core` and `@sendkora/prisma`.

### @sendkora/core

- `createSendkora()` with Resend-shaped `send()` returning `{ data, error }`, React Email through
  the `react` field, attachments, inline images, tags, idempotency keys and tenants.
- Routes per kind of email (transactional, marketing) with retries on temporary errors and
  failover to the next provider on permanent ones.
- Modes: production, development (every email to Mailpit, never a real provider) and test
  (`mail.outbox`); no mode and no `NODE_ENV` is a startup error.
- Providers, each its own entry point: ZeptoMail, Amazon SES (SESv2 signed with `aws4fetch`,
  events through SNS with signature and topic checks), Emailit, Brevo, Mailgun (US and EU), SMTP
  (`nodemailer`) and a test provider.
- `mail.webhooks.handle(request)`: signature checks, events recorded once, suppression after hard
  bounces and complaints, `onEvent`.
- `mail.domains.add()` and `verify()`: DNS records from each provider and a DMARC starting policy.
- The `Store` interface, `memoryStore()`, stats by day, kind, category, provider or tag, and the
  shared contract `runStoreContract()` at `@sendkora/core/testing`.
- Keys masked as `[redacted]` in every error; the browser entry throws.

### Known limits

- Sending was tested end to end against Mailpit (HTTP and SMTP). The provider APIs (ZeptoMail,
  Amazon SES, Emailit, Brevo, Mailgun) are built from their documentation and checked with
  recorded requests, not yet against live accounts. Report any field a provider refuses.

### @sendkora/prisma

- `prismaStore(prisma)` and the four models of `schema.prisma` (PostgreSQL, MySQL, SQLite).
