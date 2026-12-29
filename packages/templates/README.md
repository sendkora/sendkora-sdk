# @sendkora/templates

Five email layouts for [React Email](https://react.email), drawn in your app's colours, fonts and
logo. Each layout carries five ready contents (verification code, magic link, password reset,
invitation, welcome) plus a free one, in English and French.

- A **model** is a layout: header, body, footer and where the logo goes. Pick one by its id.
- A **content** is what the email says. It is plain data, so any model can show any content.
- Tables only, light and dark mode, a plain-text version, under 15 KB per email.
- Copy a model into your app and change it: `bunx @sendkora/cli add card`.

## Install

```sh
bun add @sendkora/templates react react-email
# or: npm install @sendkora/templates react react-email
```

## Quick start

```ts
// sendkora.config.ts
import { defineConfig } from "@sendkora/templates";

export default defineConfig({
  template: "card",
  theme: {
    name: "Nuvia",
    brand: "#1D4ED8",
    radius: 8,
    fontBody: "Inter",
    logo: { src: "https://nuvia.app/logo.png", width: 240, height: 48 },
  },
  locale: "fr",
  timeZone: "Africa/Porto-Novo",
});
```

```ts
import { createSendkora } from "@sendkora/core";
import { createEmails } from "@sendkora/templates";
import config from "./sendkora.config";

const mail = createSendkora({
  /* providers and routes */
});
const emails = createEmails(config);

await mail.send({
  from: "Nuvia <hello@nuvia.app>",
  to: user.email,
  subject: "Votre code Nuvia",
  react: emails.verificationCode({ code: "482913", expiresInMinutes: 10 }),
});
```

`bunx @sendkora/cli use card` writes the config for you and reads your brand colour, radius and fonts
from your CSS variables (`--primary`, `--radius`, `--font-sans`).

**The logo is an address, never an attachment.** Serve the PNG from your app's public folder and give
its full address: `` src: `${process.env.APP_URL}/email/logo.png` ``. `http://localhost` is accepted
while you develop, Mailpit shows it on your computer. `sendkora doctor` checks that it answers.

The theme is required: an app's email never carries the Sendkora brand by mistake. Only `name` and
`brand` are needed; the button text colour, the dark-mode colours and the tint are computed to stay
readable.

## Models

| Id          | Look                                                                                 |
| ----------- | ------------------------------------------------------------------------------------ |
| `letter`    | A left-aligned letter, no card and no background. The sturdiest when colours invert. |
| `card`      | A bordered card on a background tinted with your colour.                             |
| `ticket`    | The code or the action in a large panel, then a receipt-style summary.               |
| `console`   | Dark first, monospaced labels. For developer tools.                                  |
| `editorial` | A large title and a rule of colour down the side.                                    |

| letter                                                                                            | card                                                                                          | ticket                                                                                            | console                                                                                             | editorial                                                                                               |
| ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| ![letter](https://raw.githubusercontent.com/sendkora/sendkora-sdk/main/gallery/images/letter.png) | ![card](https://raw.githubusercontent.com/sendkora/sendkora-sdk/main/gallery/images/card.png) | ![ticket](https://raw.githubusercontent.com/sendkora/sendkora-sdk/main/gallery/images/ticket.png) | ![console](https://raw.githubusercontent.com/sendkora/sendkora-sdk/main/gallery/images/console.png) | ![editorial](https://raw.githubusercontent.com/sendkora/sendkora-sdk/main/gallery/images/editorial.png) |

See every model with every content, light and dark, in the
[gallery](https://sendkora.github.io/sendkora-sdk/). Clicking a model copies its command.

## Support in mail apps

**Phones.** The CI lays out every email in a browser at 320, 360, 390 and 430 px: a code stays on one
line, the text beside the logo goes under it, a button takes the whole width. It checks them again
without the `<style>` block, which the Gmail app drops for an address that is not Google's: they still
fit, with less room around the text.

**Outlook for Windows** draws with Word: square corners, the next font of your list instead of a web
font, no phone rules. The rest holds: spacing, alignment, colours, one logo.

**Everywhere.** Mailpit's [HTML check](https://mailpit.axllent.org/docs/usage/html-check/) counts what each mail app
supports. The CI refuses a model that drops below its lowest score:

| Model       | `verification-code` | `magic-link` | `reset-password` | `invitation` | `welcome` | `custom` |
| ----------- | ------------------- | ------------ | ---------------- | ------------ | --------- | -------- |
| `letter`    | 96.1%               | 95.5%        | 94.9%            | 95.5%        | 95.6%     | 95.1%    |
| `card`      | 94.6%               | 94.2%        | 93.8%            | 94.8%        | 94.3%     | 94.7%    |
| `ticket`    | 96.0%               | 95.4%        | 95.7%            | 96.2%        | 95.9%     | 96.0%    |
| `console`   | 96.0%               | 95.3%        | 95.4%            | 95.9%        | 95.9%     | 95.7%    |
| `editorial` | 96.7%               | 96.0%        | 96.5%            | 96.4%        | 96.0%     | 96.3%    |

With Mailpit v1.35.1, a logo in two versions and no web font. `bunx @sendkora/cli preview` prints the
score of your own emails and what costs the most.

- A web font (`fontUrl`) costs 1 to 4 points: each weight counts, and Gmail and Outlook ignore it. List
  only the weights your model uses: 400 and 600, plus 500 for the title of `editorial`.
- 100% is not the goal. Dark mode, for one, needs a media query that some apps ignore.
- In a model of your own, a property repeated on every paragraph costs the most. Say an inherited one
  (`color`, `wordBreak`) once, on the element around them.

## Contents

| Function           | Required                         | Optional                                                |
| ------------------ | -------------------------------- | ------------------------------------------------------- |
| `verificationCode` | `code`                           | `expiresInMinutes`, `requestedAt`, `email`              |
| `magicLink`        | `url`                            | `expiresInMinutes`, `requestedAt`, `device`, `location` |
| `resetPassword`    | `url`                            | `expiresInMinutes`, `requestedAt`, `device`             |
| `invitation`       | `url`, `inviterName`, `teamName` | `role`, `memberCount`, `expiresInDays`, `email`         |
| `welcome`          | `url`                            | `userName`, `steps`                                     |
| `custom`           | `title`                          | `intro`, `code`, `button`, `rows`, `steps`, `note`      |

`requestedAt`, `device` and `location` describe the request: `ticket` and `console` show them,
`letter`, `card` and `editorial` leave them out to stay short.

Every content takes `copy` to replace any of its texts:

```ts
emails.welcome({ url, copy: { title: "Bienvenue dans l'équipe" } });
```

Each call can also change the model or the language:

```ts
emails.magicLink({ url }, { template: "ticket", locale: "en" });
```

A marketing email adds the unsubscribe link of its recipient to the footer:

```ts
const unsubscribeUrl = await mail.preferences.url({ address, category: "product-news" });
emails.custom({ title: "What's new in March", intro }, { unsubscribeUrl });
```

## Your own model

A model is a React component that receives `{ theme, content, locale }`. Copy one to start from
it, or pass your own:

```sh
bunx @sendkora/cli add ticket   # writes emails/ticket.tsx, exporting TicketEmail
```

```ts
import { TicketEmail } from "./emails/ticket";
export default defineConfig({ template: TicketEmail, theme: { name: "Nuvia", brand: "#1D4ED8" } });
```

The building blocks the models use (`Shell`, `Logo`, `Fallback`, `codeStyle`, `palette`) are exported
too. In a copied model:

- The `sk-…` classes carry the phone and dark-mode rules of `Shell`: keep them on what you move.
- `codeStyle(code, { size, spacing, room })` styles a code. `room` is the width it has on a 320 px
  phone: a longer code gets smaller instead of breaking.
- Outlook for Windows ignores a margin on a `Section` or a `Row`, and a table inside another does not
  inherit its alignment: use padding, and `align="center"` on a `Column`.

## Licence

MIT. Some layout ideas come from MIT-licensed work credited in [NOTICE.md](./NOTICE.md).
