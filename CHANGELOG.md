# Changelog

## 0.1.0 (unreleased)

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
