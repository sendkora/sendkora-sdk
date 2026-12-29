import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { render } from "react-email";
import { type ContentContext, type ContentId, contents, examples } from "../src/content.ts";
import { Card } from "../src/models/card.tsx";
import { Console } from "../src/models/console.tsx";
import { Editorial } from "../src/models/editorial.tsx";
import { Letter } from "../src/models/letter.tsx";
import { Ticket } from "../src/models/ticket.tsx";
import type { Model } from "../src/shell.tsx";
import { defineTheme, sendkoraTheme, type Theme } from "../src/theme.ts";

const MODELS: Record<string, Model> = {
  letter: Letter,
  card: Card,
  ticket: Ticket,
  console: Console,
  editorial: Editorial,
};

const IDS = Object.keys(contents) as ContentId[];

const MINIMAL: Record<ContentId, object> = {
  "verification-code": { code: "1234" },
  "magic-link": { url: "https://app.example.com/l" },
  "reset-password": { url: "https://app.example.com/r" },
  invitation: { url: "https://app.example.com/i", inviterName: "Awa", teamName: "Lumière" },
  welcome: { url: "https://app.example.com" },
  custom: { title: "Bonjour" },
};

async function renderBoth(
  model: Model,
  id: ContentId,
  props: object,
  theme: Theme = sendkoraTheme,
) {
  const ctx: ContentContext = { theme, locale: "fr", timeZone: "Africa/Porto-Novo" };
  const build = contents[id] as (
    p: object,
    c: ContentContext,
  ) => ReturnType<typeof contents.custom>;
  const content = build(props, ctx);
  const element = createElement(model, { theme, content, locale: "fr" });
  return { content, html: await render(element), text: await render(element, { plainText: true }) };
}

for (const [name, model] of Object.entries(MODELS)) {
  describe(`${name} model`, () => {
    for (const id of IDS) {
      test(`${id}: email-safe html with its text version`, async () => {
        const { content, html, text } = await renderBoth(model, id, examples.fr[id]);
        expect(html).not.toMatch(/display:\s*flex|display:\s*grid|position:\s*absolute/i);
        expect(new TextEncoder().encode(html).length).toBeLessThan(60_000);
        expect(html).toContain('name="color-scheme"');
        expect(html).toContain('lang="fr"');
        expect(text.toLowerCase()).toContain(content.title.toLowerCase());
        if (content.code) {
          expect(html).toMatch(/482 913|482913/);
          expect(text).toMatch(/482 913|482913/);
        }
        if (content.button) {
          expect(html).toContain(`>${content.button.url}<`);
          expect(text).toContain(content.button.url);
        }
      });

      test(`${id}: minimal props leave no empty value`, async () => {
        const { html, text } = await renderBoth(model, id, MINIMAL[id]);
        for (const output of [html, text]) expect(output).not.toMatch(/undefined|\bnull\b|NaN/);
      });
    }

    test("a custom email with a title only has no empty paragraph or lone marker", async () => {
      const { html, text } = await renderBoth(model, "custom", { title: "Hello" });
      expect(html).not.toMatch(/<p[^>]*>\s*(›\s*)?<\/p>/);
      expect(text).not.toMatch(/^\s*›\s*$/m);
    });

    test("each margin is written once: the shorthand next to the sides costs 5 points", async () => {
      for (const id of IDS) {
        const { html } = await renderBoth(model, id, examples.fr[id]);
        expect(html).not.toMatch(/<(p|h1|hr|img)\b[^>]*[";]margin:/);
      }
    });

    test("escapes text that looks like HTML", async () => {
      const { html } = await renderBoth(model, "invitation", {
        ...examples.fr.invitation,
        teamName: "<b>R&D</b>",
      });
      expect(html).toContain("&lt;b&gt;R&amp;D&lt;/b&gt;");
      expect(html).not.toContain("<b>R&D");
    });

    test("without a logo, a square mark with the initial stands in", async () => {
      const theme = defineTheme({ name: "Nuvia", brand: "#1D4ED8" });
      const { html } = await renderBoth(model, "welcome", examples.fr.welcome, theme);
      expect(html).not.toContain("<img");
      expect(html).toMatch(/>N<\//);
      expect(html).toContain("Nuvia");
    });

    test("with a logo, the dark version waits for dark mode", async () => {
      const { html } = await renderBoth(model, "welcome", examples.fr.welcome);
      expect(html).toContain("sendkora-logo-ondark.png");
      if (name === "console") return; // always dark: only the dark logo, no media query
      expect(html).toContain("sendkora-logo-color.png");
      expect(html).toContain("sendkora-logo-ondark.png");
      expect(html).toContain("prefers-color-scheme: dark");
    });
  });
}

describe("a long address in a row", () => {
  const value = "prenom.nomdefamille@entreprise.example";
  for (const [name, model] of Object.entries({ card: Card, ticket: Ticket, console: Console }))
    test(`${name}: wraps instead of widening the page on a phone`, async () => {
      const { html } = await renderBoth(model, "custom", {
        title: "Bonjour",
        rows: [{ label: "Adresse", value }],
      });
      expect(html).toMatch(new RegExp(`<td[^>]*word-break:break-word[^>]*><p[^>]*>${value}</p>`));
      expect(html).not.toMatch(/<td[^>]*word-break[^>]*><p[^>]*>Adresse</);
    });
});

describe("console model", () => {
  test("is dark in every client, without pure black or pure white", async () => {
    for (const id of IDS) {
      const { html } = await renderBoth(Console, id, examples.fr[id]);
      expect(html.toUpperCase()).not.toMatch(/#000000|#FFFFFF/);
      expect(html).toMatch(/name="color-scheme" content="dark"/);
    }
  });
});

describe("dark mode", () => {
  // Body copies its background onto an inner cell without its class; a table inside must carry both.
  const BACKDROP: Record<string, string> = {
    letter: "sk-paper",
    card: "sk-canvas",
    ticket: "sk-canvas",
    editorial: "sk-paper",
  };
  for (const [name, cls] of Object.entries(BACKDROP)) {
    test(`${name}: the page background can be repainted`, async () => {
      const { html } = await renderBoth(MODELS[name] as Model, "welcome", examples.fr.welcome);
      expect(html).toMatch(
        new RegExp(`<table[^>]*class="${cls}"[^>]*style="[^"]*background-color:#`),
      );
    });
  }
});
