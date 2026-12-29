# Moving from Resend

Sendkora's `send()` takes Resend's fields and returns Resend's `{ data, error }`, so most calls
change by their first line only. Resend can stay your provider, with another one behind it when it
refuses or goes down, or leave.

## 1. Replace the client

```ts
// Before
import { Resend } from "resend";
const resend = new Resend(process.env.RESEND_API_KEY);

// After
import { createSendkora } from "@sendkora/core";
import { resend } from "@sendkora/core/resend";

export const mail = createSendkora({
  providers: [
    resend({
      apiKey: process.env.RESEND_API_KEY!,
      webhookSecret: process.env.RESEND_WEBHOOK_SECRET,
    }),
  ],
  routes: { transactional: { providers: ["resend"] } },
});
```

Same account, same domain, same key: your recipients see no change. Add a second provider once this
works, and change their order when you want to:

```ts
import { ses } from "@sendkora/core/ses";

providers: [resend({ … }), ses({ region: "eu-west-1", accessKeyId, secretAccessKey })],
routes: { transactional: { providers: ["resend", "ses"] } },
```

Over Resend's daily or monthly quota, a route goes on to the next provider.

## 2. Replace the calls

```ts
// Before
const { data, error } = await resend.emails.send(payload, { idempotencyKey: "order-1" });
// After
const { data, error } = await mail.send({ ...payload, idempotencyKey: "order-1" });
```

| Resend                         | Sendkora                                                           |
| ------------------------------ | ------------------------------------------------------------------ |
| `from`, `to`, `cc`, `bcc`      | The same                                                           |
| `replyTo`                      | The same                                                           |
| `subject`, `html`, `text`      | The same                                                           |
| `react`                        | The same (install `react-email`)                                 |
| `headers`, `tags`              | The same                                                           |
| `attachments[].content`        | The same: bytes or base64                                          |
| `attachments[].path` (a URL)   | Not supported: download the file and pass its bytes                |
| `attachments[].contentId`      | The same                                                           |
| `scheduledAt`                  | The same, as a `Date` or ISO 8601 (no "in 1 min"); needs a `queue` |
| `{ idempotencyKey }` option    | `idempotencyKey` field (needs a store)                             |
| `resend.batch.send()`          | One `mail.send()` per email                                        |
| `data.id`                      | The same, plus `status`, `provider` and `skipped`                  |
| `error.name`, `error.message`  | The same shape; names in the core README                           |

## 3. Replace the webhooks

With Sendkora, each provider posts to `/webhooks/<provider>` and `mail.webhooks.handle(request)`
checks its own signature (core README, "Webhooks"). For Resend, change the address of your webhook to
`/webhooks/resend` and give its signing secret (`whsec_…`) as `webhookSecret`.

| Resend event             | Sendkora event              |
| ------------------------ | --------------------------- |
| `email.sent`             | `sent`                      |
| `email.delivered`        | `delivered`                 |
| `email.delivery_delayed` | `delayed`                   |
| `email.bounced`          | `bounced` or `soft_bounced` |
| `email.suppressed`       | `bounced`                   |
| `email.complained`       | `complained`                |
| `email.failed`           | `failed`                    |
| `email.opened`           | `opened`                    |
| `email.clicked`          | `clicked`                   |

Sendkora suppresses bounced and complaining addresses itself when you pass a store; read them with
`store.recipient(address)`.

## 4. Move the domains

Resend's domain stays as it is. For the other providers, run `mail.domains.add("acme.com")` once: it
declares the domain at each provider of your routes, finds it where it exists, and returns the DNS
records to publish. If you leave Resend, keep its records until the new ones verify
(`mail.domains.verify(setup)`), then remove them.
