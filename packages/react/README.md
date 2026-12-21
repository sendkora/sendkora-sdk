# @sendkora/react

The pages behind [Sendkora](../core)'s unsubscribe links: a preference center and an unsubscribe
page, as React components. They are plain forms that post to the page itself, so they work
without JavaScript and in any React framework. English and French.

## Install

```sh
bun add @sendkora/core @sendkora/react react
```

`createSendkora()` needs `preferences` (core README, "Preferences and unsubscribe").

## The unsubscribe page

One route at your `unsubscribeUrl`. Example with a server-rendered framework:

```tsx
import { Unsubscribe } from "@sendkora/react";
import { mail } from "./mail";

const labels = {
  security: { label: "Sécurité du compte", description: "Connexions et codes" },
  "product-news": { label: "Nouveautés", description: "Une fois par mois" },
};

// GET /unsubscribe?token=…
export async function UnsubscribePage({ searchParams }) {
  const state = await mail.preferences.get(searchParams.token ?? "");
  if (!state) return <p>Ce lien n'est plus valable.</p>;
  return (
    <Unsubscribe
      state={state}
      labels={labels}
      locale="fr"
      saved={searchParams.saved === "1"}
      manageUrl={`/preferences?token=${searchParams.token}`}
    />
  );
}

// POST /unsubscribe?token=…: mail apps' one-click requests and the page's forms
export const POST = (request: Request) => mail.preferences.handle(request);
```

The form posts to the page's own address. Where a page and a POST handler cannot share an
address (Next.js App Router: `page.tsx` and `route.ts`), make `unsubscribeUrl` a route handler
that redirects its GET to the page and answers its POST with `mail.preferences.handle(request,
{ redirectTo: "/unsubscribe" })`, and give the components `action={unsubscribeUrlWithToken}`.
The same goes for the page behind `manageUrl`: its form needs that POST handler too.

`Unsubscribe` asks before turning the link's category off (mail scanners open links, so a visit
changes nothing), then confirms and offers to subscribe again. A link made without a category,
or a category the app does not declare, shows the preference center.

`PreferenceCenter` lists every category with a checkbox; required ones are shown checked and
locked. Same props, without `manageUrl`.

| Prop        | What it does                                                       |
| ----------- | ------------------------------------------------------------------ |
| `state`     | `await mail.preferences.get(token)`                                |
| `labels`    | `{ [categoryId]: { label, description? } }`; the id when left out  |
| `locale`    | `"en"` (default) or `"fr"`                                         |
| `saved`     | Shows that the choices were saved (`saved=1` after a post)         |
| `action`    | Where the form posts (a URL or a React 19 action); the page itself |
| `unstyled`  | Leaves out the built-in stylesheet                                 |
| `manageUrl` | `Unsubscribe` only: a link to the preference center                |

## Style

The built-in stylesheet takes its colours from the page (`currentColor`), so it suits light and
dark themes, and works from 320 px wide. Set `--sk-brand` (and `--sk-on-brand`, the button
text) to your colours, or pass `unstyled` and style the `sk-*` classes yourself. With a React 19
`action`, call `mail.preferences.update(token, formData)` in it.

## License

MIT
