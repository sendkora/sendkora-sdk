---
name: sendkora
description: Add or replace email sending in a TypeScript server app with Sendkora (@sendkora/* packages), or move an app from Resend, Nodemailer or a provider SDK to it. Use when the user asks to send transactional or marketing email, set up ZeptoMail, Amazon SES, Emailit, Brevo, Mailgun or SMTP, add email failover, handle bounce and complaint webhooks, see sent emails in Mailpit, or keep an email log and delivery stats.
---

# Sendkora

Before writing any code, read the full guide and follow it step by step:
`node_modules/@sendkora/core/integrate.md` once `@sendkora/core` is installed, else
[docs/agents/integrate.md](https://github.com/sendkora/sendkora-sdk/blob/main/docs/agents/integrate.md).

## Steps

1. Detect: package manager, framework, the current email client and its call sites, React Email
   templates, Prisma, environment validation, Docker Compose.
2. Install `@sendkora/core`, plus `@sendkora/prisma`, `@react-email/render`, `aws4fetch` or
   `nodemailer` when the app needs them.
3. Create one client in server code, keys from the environment, routes in order of preference.
4. Replace each send with `mail.send()`: check `error` instead of catching; keep idempotency keys
   on sends a retry could repeat.
5. Add `POST /api/webhooks/:provider` passing the raw `Request` to `mail.webhooks.handle()`.
6. Development through Mailpit, tests on `mail.outbox`.
7. Check types, tests and one email per kind in Mailpit; tell the owner what to set in each
   provider's console.

## Moving from Resend

Follow [docs/migration/resend.md](https://github.com/sendkora/sendkora-sdk/blob/main/docs/migration/resend.md):
the fields are the same, `idempotencyKey` moves into the payload, attachments by URL and
scheduled sends need app code.

## Never

- Send real email from development or tests.
- Log a key or put it in an error.
- Import `@sendkora/core` from code that reaches the browser.
