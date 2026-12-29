# Sendkora

Send email from your TypeScript apps through ZeptoMail, Amazon SES, Emailit, Brevo, Mailgun, Resend or
any SMTP server: failover between providers, a queue that outlives outages, signed webhooks, a log and
stats in your own database, React Email, and every email in Mailpit during development.

```ts
const { data, error } = await mail.send({
  from: "Acme <no-reply@acme.com>",
  to: "awa@example.com",
  subject: "Your code",
  react: <VerifyEmail code="482913" />,
});
```

## Packages

| Package                                     | What it does                                                          |
| ------------------------------------------- | --------------------------------------------------------------------- |
| [`@sendkora/core`](packages/core)           | Client, providers, failover, queue, webhooks, domains, preferences    |
| [`@sendkora/prisma`](packages/prisma)       | The log, events, suppressions and stats in your database, with Prisma |
| [`@sendkora/drizzle`](packages/drizzle)     | The same, with Drizzle: PostgreSQL, MySQL or SQLite                   |
| [`@sendkora/templates`](packages/templates) | Five email layouts drawn in your app's colours, fonts and logo        |
| [`@sendkora/cli`](packages/cli)             | `bunx @sendkora/cli use card`: pick a layout, preview it in Mailpit   |
| [`@sendkora/react`](packages/react)         | The preference center and unsubscribe page, as React forms            |

## Email layouts

Five models, each with a verification code, a magic link, a password reset, an invitation and a
welcome email, in English and French. Pick one by its id; it takes your brand colour, radius,
fonts and logo.

| letter                               | card                             | ticket                               |
| ------------------------------------ | -------------------------------- | ------------------------------------ |
| ![letter](gallery/images/letter.png) | ![card](gallery/images/card.png) | ![ticket](gallery/images/ticket.png) |

| console                                | editorial                                  |
| -------------------------------------- | ------------------------------------------ |
| ![console](gallery/images/console.png) | ![editorial](gallery/images/editorial.png) |

```sh
bunx @sendkora/cli use card
```

Every model with every content, light and dark, in four brands:
[the gallery](https://sendkora.github.io/sendkora-sdk/).

## Guides

- [Getting started](packages/core/README.md)
- [Email layouts](packages/templates/README.md)
- [Moving from Resend](docs/migration/resend.md)
- [For coding agents](docs/agents/integrate.md)

## Development

```sh
bun install
bun run check   # build, lint, types
bun run test    # build, then every test
```

The live tests run when Mailpit is up (`axllent/mailpit:v1.35.1`, the version of the CI: the HTML check
scores follow it):
`SENDKORA_TEST_MAILPIT=http://localhost:8025 SENDKORA_TEST_SMTP=smtp://localhost:1025 bun run test`.

## License

MIT
