# Sendkora

Send email from your TypeScript apps through ZeptoMail, Amazon SES, Emailit, Brevo, Mailgun or any
SMTP server: failover between providers, signed webhooks, a log and stats in your own database,
React Email, and every email in Mailpit during development.

```ts
const { data, error } = await mail.send({
  from: "Acme <no-reply@acme.com>",
  to: "awa@example.com",
  subject: "Your code",
  react: <VerifyEmail code="482913" />,
});
```

## Packages

| Package                               | What it does                                                          |
| ------------------------------------- | --------------------------------------------------------------------- |
| [`@sendkora/core`](packages/core)     | Client, providers, routes and failover, webhooks, domains, modes      |
| [`@sendkora/prisma`](packages/prisma) | The log, events, suppressions and stats in your database, with Prisma |

## Guides

- [Getting started](packages/core/README.md)
- [Moving from Resend](docs/migration/resend.md)
- [For coding agents](docs/agents/integrate.md)

## Development

```sh
bun install
bun run check   # build, lint, types
bun run test    # build, then every test
```

The live tests run when Mailpit is up:
`SENDKORA_TEST_MAILPIT=http://localhost:8025 SENDKORA_TEST_SMTP=smtp://localhost:1025 bun run test`.

## License

MIT
