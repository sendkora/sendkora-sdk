# @sendkora/cli

The `sendkora` command: pick one of the five [email layouts](../templates), with your app's colours
read from its CSS, copy a layout into your app to change it, and see every email in Mailpit.

```sh
bunx @sendkora/cli templates          # the five layouts (--json for agents)
bunx @sendkora/cli use card           # writes sendkora.config.ts from your CSS variables
bunx @sendkora/cli add card           # copies the layout to emails/card.tsx (--force replaces)
bunx @sendkora/cli preview            # sends every example email to Mailpit (--to <address>)
                                      # and prints its HTML check score
bunx @sendkora/cli doctor             # checks the config, the contrast, the logo and Mailpit
```

See the layouts in the [gallery](https://sendkora.github.io/sendkora-sdk/): clicking one copies
its `use` command.

`use` reads `--primary`, `--primary-foreground`, `--radius`, `--font-sans` and `--font-heading`
from `:root`, `.dark` and `@theme` (shadcn v3 and v4, Tailwind 4), in hex, `rgb()`, `hsl()` or
`oklch()`. Add your logo to the theme by hand: the address of a PNG your app serves, with its
width and height. Never attach it to the emails.

`preview` and `doctor` load `sendkora.config.ts`, which needs Bun or Node 22.18+. Once the config
imports a model copied with `add` (a `.tsx` file), or on an older Node, run them with Bun:
`bunx --bun @sendkora/cli preview`. Mailpit must run at http://localhost:8025:

```sh
docker run -d -p 8025:8025 -p 1025:1025 axllent/mailpit
```

## Licence

MIT
