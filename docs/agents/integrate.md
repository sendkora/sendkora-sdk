# Integrating Sendkora (guide for coding agents)

You are adding email sending to a TypeScript server app with `@sendkora/core`. Follow these
steps in order; the core README (`node_modules/@sendkora/core/README.md`) has the details.

## 1. Find what the app already has

- An email client (`resend`, `nodemailer`, `@sendgrid/mail`, a provider SDK): every call site of
  it is a call to replace. List them before changing anything.
- Templates: React Email components (`.tsx` under `emails/`) go in the `react` field; HTML
  strings go in `html`. An app with no templates, or with plain ones, can take a model from
  `@sendkora/templates` (step 4).
- Emails the app builds itself in an auth library (Better Auth, Auth.js, Lucia): each callback
  is a send to replace, usually with a ready content (step 5).
- A Prisma schema or a Drizzle one: use `@sendkora/prisma` or `@sendkora/drizzle` as the store
  (export Sendkora's tables from the Drizzle schema, from the entry point of its database).
- The framework, for the webhook route: Next.js, Elysia, TanStack Start, Hono or another.

## 2. Install

```sh
bun add @sendkora/core            # or npm / pnpm, as the app does
bun add @sendkora/prisma          # if the app uses Prisma
bun add @sendkora/drizzle         # if the app uses Drizzle
bun add react-email               # if templates are React Email
bun add @sendkora/templates react react-email   # to use the ready models
bun add aws4fetch                 # if a provider is Amazon SES
bun add nodemailer                # if a provider is SMTP
bun add pg-boss                   # if the app has PostgreSQL and emails must outlive an outage
```

## 3. Create one client, in server code only

Put it in one module (`src/server/mail.ts`, `lib/mail.ts`) and import it from server code. Never
import `@sendkora/core` from a file that can reach the browser: it throws there on purpose.

- Read every key from the environment, and add each new variable to the app's `.env.example`
  and to its startup validation if it has one.
- Name the route's providers in order of preference; put SMTP or a second provider last for
  failover.
- An app that sends with Resend today keeps it as its first provider (`@sendkora/core/resend`, the
  same key and domain): recipients see no change, and a second provider can come behind it later.
- Add a `queue` (core README, "Queue") when the app already has a worker or a job queue, or when
  losing an email during a provider outage matters. On PostgreSQL use `pgBossQueue(boss)`, with its
  own `name` if another app shares the database, and start `queue.work(mail.processJob)` in the
  worker process: without it nothing is sent. On a platform with no long-running process, plug the
  platform's queue into `queue.add()` instead.
- Do not set `mode` in code: `NODE_ENV` decides (production sends, development goes to Mailpit,
  test keeps emails in `mail.outbox`).

## 4. Pick the look of the emails

The models are layouts (header, body, footer, logo); each one shows every content. Skip this
step if the app keeps its own templates.

```sh
bunx @sendkora/cli templates --json   # the five models, with what each looks like
bunx @sendkora/cli use card           # writes sendkora.config.ts with the app's colours
```

- Use the model the owner named. If they named none, show them the gallery
  (https://sendkora.github.io/sendkora-sdk/) and ask; do not pick for them.
- `use` reads the brand colour, radius and fonts from the app's CSS variables (`--primary`,
  `--radius`, `--font-sans`, shadcn v3 and v4). Check the theme it wrote and set `name`.
- **The logo is an address, never an attachment.** Put the PNG in the app's public folder and give
  its full address and size: `logo: { src: `${process.env.APP_URL}/email/logo.png`, width, height }`.
  `http://localhost` works while developing: Mailpit shows it on this computer. Do not put it in
  `attachments`, not even inline with a `contentId`: every email would carry it, mail apps list it
  as a file, and a route skips the providers that cannot send inline images. SVG does not show in
  Gmail.
- Build the emails once, next to the client: `const emails = createEmails(config)`, then
  `react: emails.verificationCode({ code })` in `mail.send()`. The contents and their fields are
  in `node_modules/@sendkora/templates/README.md`.
- To change a model, copy it into the app: `bunx @sendkora/cli add card` writes `emails/card.tsx`; set
  `template` in the config to the component it prints (`CardEmail`).
- `bunx @sendkora/cli preview` sends every content to Mailpit and prints its HTML check score: keep a
  copied model close to the scores in the templates README, and look at it at 320 px wide: a code
  on one line (`codeStyle`), nothing squeezed next to the logo. `bunx @sendkora/cli doctor` checks the
  config, the contrast of the colours, the logo and Mailpit. Run them as
  `bunx --bun @sendkora/cli ...` once the config imports a copied model (Node cannot load `.tsx`),
  and on Node older than 22.18.

## 5. Replace each send

`mail.send()` takes Resend's fields. It returns `{ data, error }` and never throws for a failed
send: check `error` where the old code caught an exception. Keep `idempotencyKey` on any send a
retry could repeat (an order confirmation, a payment receipt). With a queue, `data.status` is
`queued`: do not tell the user the email was delivered, read its result in the store.

With Better Auth, the callbacks map to the ready contents:

| Better Auth callback                                       | Content                                              |
| ---------------------------------------------------------- | ---------------------------------------------------- |
| `emailOTP` `sendVerificationOTP({ email, otp, type })`     | `verificationCode({ code: otp, email })`             |
| `magicLink` `sendMagicLink({ email, url, token })`         | `magicLink({ url })`                                 |
| `emailAndPassword` `sendResetPassword({ user, url })`      | `resetPassword({ url })`                             |
| `emailVerification` `sendVerificationEmail({ user, url })` | `custom({ title, button: { label, url } })`          |
| `organization` `sendInvitationEmail(data)`                 | `invitation({ url, inviterName, teamName, role })`   |

- `type` is `sign-in`, `email-verification` or `forget-password`, and the default text asks to
  confirm an email address: for the other two, pass `copy: { title, intro }` with the right words.
- For an invitation, `inviterName` is `data.inviter.user.name`, `teamName` is
  `data.organization.name`, `email` is `data.email`, and the app builds `url` from `data.id`.
  `data.role` is a key (`admin`): map it to the label users see before passing it as `role`.
- Keep the subject in the app's language; the content's `locale` follows the config.

## 6. Add the webhook route

One route, `POST /api/webhooks/:provider`, that passes the raw `Request` to
`mail.webhooks.handle(request)` and returns its `Response`. Do not parse the body before: the
signature is checked on the raw text. Then tell the owner which address and secret to set in each
provider's console (core README, "Webhooks"); you cannot do that part.

When the app sends marketing email or lets people turn notifications off, add `preferences`
(core README, "Preferences and unsubscribe"): ask the owner for the categories and which ones
are required, put the secret in the environment (and its validation), give each send its
`category`, and add the unsubscribe page: `GET` renders `@sendkora/react`'s `Unsubscribe` with
`mail.preferences.get(token)`, `POST` returns `mail.preferences.handle(request)`. Marketing
emails pass `unsubscribeUrl` to the template. The store needs the `sendkora_preferences` table:
run the migration.

## 7. Development and tests

- Development: Mailpit must run (`docker run -d -p 8025:8025 -p 1025:1025 axllent/mailpit`);
  add it to the app's Docker Compose file if it has one.
- Tests: use `mode: "test"` and assert on `mail.outbox`. To test failover, use `testProvider()`
  from `@sendkora/core/test` with `fail`.

## 8. Check

- Type check and tests pass.
- In development, one email of each kind arrives in Mailpit (http://localhost:8025); with the
  ready models, `bunx @sendkora/cli preview` sends them all.
- No key appears in a log line or an error shown to users.

## Rules

- Never send real email from tests or development.
- Never attach the logo, or any picture every email shares: give its address (step 4).
- Never log a provider key or put it in an error message.
- Never call a provider SDK directly next to Sendkora: one path for every email.
