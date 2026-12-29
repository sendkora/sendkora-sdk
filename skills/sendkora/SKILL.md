---
name: sendkora
description: Add or replace email sending in a TypeScript server app with Sendkora (@sendkora/* packages), give the app's emails a designed layout in its own colours, or move an app from Resend, Nodemailer or a provider SDK to it. Use when the user asks to send transactional or marketing email, set up ZeptoMail, Amazon SES, Emailit, Brevo, Mailgun, Resend or SMTP, add email failover, pick or customise an email template, replace the emails of Better Auth (verification code, magic link, password reset, invitation), handle bounce and complaint webhooks, add an unsubscribe link or notification preferences, see sent emails in Mailpit, queue, retry or schedule emails, or keep an email log and delivery stats.
---

# Sendkora

Before writing any code, read the full guide and follow it step by step:
`node_modules/@sendkora/core/integrate.md` once `@sendkora/core` is installed, else
[docs/agents/integrate.md](https://github.com/sendkora/sendkora-sdk/blob/main/docs/agents/integrate.md).

## Steps

1. Detect: package manager, framework, the current email client and its call sites, React Email
   templates, emails built in an auth library, Prisma or Drizzle, environment validation, Docker
   Compose.
2. Install `@sendkora/core`, plus `@sendkora/prisma` or `@sendkora/drizzle`, `@sendkora/templates` with `react` and
   `react-email`, `aws4fetch` or `nodemailer` when the app needs them.
3. Create one client in server code, keys from the environment, routes in order of preference. With
   a worker, a job queue or scheduled emails, add a `queue` (guide, step 3) and start its worker.
4. For the ready layouts: `bunx @sendkora/cli templates --json`, then `bunx @sendkora/cli use <id>` with the
   model the owner chose (show them https://sendkora.github.io/sendkora-sdk/ if they have not).
   Check the theme it read from the CSS, add the logo as the address of a PNG the app serves
   (`${APP_URL}/email/logo.png`; `http://localhost` works while developing), then
   `createEmails(config)`. `bunx @sendkora/cli add <id>` copies a model into the app to change it.
5. Replace each send with `mail.send()`: check `error` instead of catching; keep idempotency keys
   on sends a retry could repeat.
6. Replace the app's own emails with the ready contents. Better Auth:
   - `sendVerificationOTP({ email, otp, type })` → `emails.verificationCode({ code: otp, email })`,
     with `copy: { title, intro }` for the `sign-in` and `forget-password` types
   - `sendMagicLink({ email, url, token })` → `emails.magicLink({ url })`
   - `sendResetPassword({ user, url, token })` → `emails.resetPassword({ url })`
   - `sendInvitationEmail({ id, email, inviter, organization, role })` →
     `emails.invitation({ url, inviterName: inviter.user.name, teamName: organization.name, role })`,
     with `role` mapped from its key to the label users see
7. Add `POST /api/webhooks/:provider` passing the raw `Request` to `mail.webhooks.handle()`.
   For marketing email or notification settings, add `preferences`, a `category` on each send
   and the unsubscribe page with `@sendkora/react` (guide, step 6).
8. Development through Mailpit (`bunx @sendkora/cli preview` sends every content), tests on
   `mail.outbox`.
9. Check types, tests, `bunx @sendkora/cli doctor` and one email per kind in Mailpit; tell the owner
   what to set in each provider's console.

## Moving from Resend

Follow [docs/migration/resend.md](https://github.com/sendkora/sendkora-sdk/blob/main/docs/migration/resend.md):
keep Resend as the first provider while the code changes, then add a second one behind it. The fields
are the same, `idempotencyKey` moves into the payload, attachments by URL need app code and
`scheduledAt` needs a `queue`.

## Never

- Send real email from development or tests.
- Attach the logo, or any picture every email shares, not even inline (`contentId`): give its
  address.
- Log a key or put it in an error.
- Import `@sendkora/core` from code that reaches the browser.
- Pick a model for the owner, or ship an app's email with the Sendkora brand.
