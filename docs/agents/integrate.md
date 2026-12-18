# Integrating Sendkora (guide for coding agents)

You are adding email sending to a TypeScript server app with `@sendkora/core`. Follow these
steps in order; the core README (`node_modules/@sendkora/core/README.md`) has the details.

## 1. Find what the app already has

- An email client (`resend`, `nodemailer`, `@sendgrid/mail`, a provider SDK): every call site of
  it is a call to replace. List them before changing anything.
- Templates: React Email components (`.tsx` under `emails/`) go in the `react` field; HTML
  strings go in `html`.
- A Prisma schema: if there is one, use `@sendkora/prisma` as the store.
- The framework, for the webhook route: Next.js, Elysia, TanStack Start, Hono or another.

## 2. Install

```sh
bun add @sendkora/core            # or npm / pnpm, as the app does
bun add @sendkora/prisma          # if the app uses Prisma
bun add @react-email/render       # if templates are React Email
bun add aws4fetch                 # if a provider is Amazon SES
bun add nodemailer                # if a provider is SMTP
```

## 3. Create one client, in server code only

Put it in one module (`src/server/mail.ts`, `lib/mail.ts`) and import it from server code. Never
import `@sendkora/core` from a file that can reach the browser: it throws there on purpose.

- Read every key from the environment, and add each new variable to the app's `.env.example`
  and to its startup validation if it has one.
- Name the route's providers in order of preference; put SMTP or a second provider last for
  failover.
- Do not set `mode` in code: `NODE_ENV` decides (production sends, development goes to Mailpit,
  test keeps emails in `mail.outbox`).

## 4. Replace each send

`mail.send()` takes Resend's fields. It returns `{ data, error }` and never throws for a failed
send: check `error` where the old code caught an exception. Keep `idempotencyKey` on any send a
retry could repeat (an order confirmation, a payment receipt).

## 5. Add the webhook route

One route, `POST /api/webhooks/:provider`, that passes the raw `Request` to
`mail.webhooks.handle(request)` and returns its `Response`. Do not parse the body before: the
signature is checked on the raw text. Then tell the owner which address and secret to set in each
provider's console (core README, "Webhooks"); you cannot do that part.

## 6. Development and tests

- Development: Mailpit must run (`docker run -d -p 8025:8025 -p 1025:1025 axllent/mailpit`);
  add it to the app's Docker Compose file if it has one.
- Tests: use `mode: "test"` and assert on `mail.outbox`. To test failover, use `testProvider()`
  from `@sendkora/core/test` with `fail`.

## 7. Check

- Type check and tests pass.
- In development, one email of each kind arrives in Mailpit (http://localhost:8025).
- No key appears in a log line or an error shown to users.

## Rules

- Never send real email from tests or development.
- Never log a provider key or put it in an error message.
- Never call a provider SDK directly next to Sendkora: one path for every email.
