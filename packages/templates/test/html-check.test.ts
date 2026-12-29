/*
 * Every example email in Mailpit's HTML check, which counts what each mail app supports
 * (caniemail.com). It needs a running Mailpit: the CI job "test with Mailpit", or yours. Mailpit
 * keeps only the worst partial and the worst unsupported warning of an email, each multiplied by
 * the share of elements it touches: a property on every paragraph costs the most.
 */
import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { render } from "react-email";
import { type ContentId, contents, type EmailContent, examples } from "../src/content.ts";
import { type ModelId, models } from "../src/emails.tsx";
import { sendkoraTheme } from "../src/theme.ts";

const MAILPIT = process.env.SENDKORA_TEST_MAILPIT;

/** The lowest score of each model, with Mailpit v1.35.1. Raise it when the model improves. */
const MINIMUM: Record<ModelId, number> = {
  letter: 94.8,
  card: 93.7,
  ticket: 95.3,
  console: 95.2,
  editorial: 95.9,
};

/** The warnings that stay, and why. A new one needs its reason here, or another way to do it. */
const KEPT: Record<string, string> = {
  "css-at-media": "dark mode, for Apple Mail and Outlook for Mac",
  "html-style": "holds the dark mode; without it the email stays light",
  "html-body": "webmails turn it into a div; the first table carries the same style",
  "css-margin": "zero, on the body; only negative and `auto` values are missing somewhere",
  "css-padding":
    "Outlook for Windows reads it on table cells only; a button has its own spaces there",
  "css-text-align": "only `start`, `end` and `match-parent` are missing, never used",
  "css-line-height": "in px; Outlook for Windows may add a little",
  "css-display": "block, inline-block and none only: the missing values are flex and grid",
  "css-display-none": "the inbox preview line, and the dark logo until dark mode",
  "css-overflow": "hides them too, and clips the round corners of a ticket",
  "css-max-height": "hides them where `display: none` does not",
  "css-opacity": "React Email's preview line",
  "css-max-width": "520 px on tables, where Outlook for Windows reads it",
  "css-width": "Outlook for Windows wants it on tables and cells; elsewhere a box is only wider",
  "css-height": "the coloured bands and squares; a line height gives them the same size",
  "css-background-color": "hex colours only, read everywhere",
  "css-border": "1 to 3 px, under the 8 px of Outlook for Windows",
  "css-border-radius": "square corners where it is missing",
  "css-font-weight": "400, 500 and 600: 500 is normal and 600 bold in Outlook for Windows",
  "css-letter-spacing": "a few pixels between the digits of a code",
  "css-outline": "React Email's images",
  "css-text-decoration": "a plain underline, or none",
  "css-text-underline-offset": "a lower underline in Apple Mail, the usual one elsewhere",
  "css-word-break": "a long link or address wraps instead of widening the page",
  "css-white-space": "a code stays on one line; where it is missing, its size makes it fit",
  "css-float":
    "the text beside the logo goes under it on a narrow screen; Outlook for Windows is never narrow",
};

// Without its web font, which Mailpit would download: what it costs depends on the app's theme.
const theme = structuredClone(sendkoraTheme);
delete theme.fontUrl;

type HtmlCheck = {
  Total: { Supported: number };
  Warnings: { Slug: string }[];
};

async function htmlCheck(html: string): Promise<HtmlCheck> {
  const sent = await fetch(`${MAILPIT}/api/v1/send`, {
    method: "POST",
    body: JSON.stringify({
      From: { Email: "html-check@sendkora.test" },
      To: [{ Email: "html-check@sendkora.test" }],
      Subject: "HTML check",
      HTML: html,
    }),
  });
  const { ID } = (await sent.json()) as { ID: string };
  return (await fetch(`${MAILPIT}/api/v1/message/${ID}/html-check`)).json() as Promise<HtmlCheck>;
}

describe.skipIf(!MAILPIT)("Mailpit's HTML check", () => {
  test.each(Object.keys(models) as ModelId[])(
    "%s",
    async (model) => {
      const scores: string[] = [];
      for (const id of Object.keys(contents) as ContentId[]) {
        const build = contents[id] as (props: object, context: object) => EmailContent;
        const content = build(examples.en[id], { theme, locale: "en", timeZone: "UTC" });
        const { Total, Warnings } = await htmlCheck(
          await render(createElement(models[model], { theme, content, locale: "en" })),
        );
        scores.push(`${id} ${Total.Supported.toFixed(1)}`);
        expect(Warnings.map((each) => each.Slug).filter((slug) => !(slug in KEPT))).toEqual([]);
        expect(Total.Supported).toBeGreaterThanOrEqual(MINIMUM[model]);
      }
      console.log(`${model}: ${scores.join(", ")}`);
    },
    30_000,
  );
});
