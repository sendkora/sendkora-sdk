# Moving from Resend

Sendkora's `send()` takes Resend's fields and returns Resend's `{ data, error }`, so most calls
change by their first line only. What changes is where email goes: your own provider accounts,
with failover between them, instead of Resend's.

## 1. Replace the client

```ts
// Before
import { Resend } from "resend";
const resend = new Resend(process.env.RESEND_API_KEY);

// After
import { createSendkora } from "@sendkora/core";
import { ses } from "@sendkora/core/ses";
import { smtp } from "@sendkora/core/smtp";

export const mail = createSendkora({
  providers: [ses({ region: "eu-west-1", accessKeyId, secretAccessKey }), smtp({ url: process.env.SMTP_URL! })],
  routes: { transactional: { providers: ["ses", "smtp"] } },
});
```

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
| `react`                        | The same (install `@react-email/render`)                           |
| `headers`, `tags`              | The same                                                           |
| `attachments[].content`        | The same: bytes or base64                                          |
| `attachments[].path` (a URL)   | Not supported: download the file and pass its bytes                |
| `attachments[].contentId`      | The same                                                           |
| `scheduledAt`                  | Not in 0.1 (the queue comes in 0.2): schedule the call in your app |
| `{ idempotencyKey }` option    | `idempotencyKey` field (needs a store)                             |
| `resend.batch.send()`          | One `mail.send()` per email                                        |
| `data.id`                      | The same, plus `status`, `provider` and `skipped`                  |
| `error.name`, `error.message`  | The same shape; names in the core README                           |

## 3. Replace the webhooks

Resend posts Svix-signed events to one address. With Sendkora, each provider posts to
`/webhooks/<provider>` and `mail.webhooks.handle(request)` checks its own signature (core README,
"Webhooks").

| Resend event             | Sendkora event              |
| ------------------------ | --------------------------- |
| `email.sent`             | `sent`                      |
| `email.delivered`        | `delivered`                 |
| `email.delivery_delayed` | `delayed`                   |
| `email.bounced`          | `bounced` or `soft_bounced` |
| `email.complained`       | `complained`                |
| `email.failed`           | `failed`                    |
| `email.opened`           | `opened`                    |
| `email.clicked`          | `clicked`                   |

Sendkora suppresses bounced and complaining addresses itself when you pass a store; read them with
`store.recipient(address)`.

## 4. Move the domains

Run `mail.domains.add("acme.com")` once: it declares the domain at each provider of your routes and
returns the DNS records to publish. Keep Resend's records until the new ones verify
(`mail.domains.verify(setup)`), then remove them.
