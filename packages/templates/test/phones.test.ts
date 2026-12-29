/*
 * Every email on phone screens, laid out by a real browser: a code stays on one line, nothing is
 * squeezed next to the logo, nothing is wider than the screen. Also without the <style> block, for
 * the mail apps that drop it. It needs Chromium: the CI job "test on phone screens", or
 * `bunx playwright install chromium-headless-shell` and SENDKORA_TEST_PHONES=1.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { render } from "react-email";
import { type ContentId, contents, type EmailContent, examples } from "../src/content.ts";
import { type ModelId, models } from "../src/emails.tsx";
import { defineTheme, sendkoraTheme } from "../src/theme.ts";

const THEMES = {
  logo: sendkoraTheme,
  name: defineTheme({
    name: "Atelier International",
    brand: "#0F766E",
    domain: "app.atelier-international.com",
  }),
};
const CODES = ["4829", "482913", "48291357", "482913557", "ABCD-EFGH-1234"];
const MODELS = Object.keys(models) as ModelId[];

describe.skipIf(!process.env.SENDKORA_TEST_PHONES)("on phone screens", () => {
  let folder = "";
  let found: string[] = [];

  beforeAll(async () => {
    folder = mkdtempSync(join(tmpdir(), "sendkora-phones-"));
    for (const model of MODELS)
      for (const [kind, theme] of Object.entries(THEMES))
        for (const locale of ["fr", "en"] as const) {
          const context = { theme, locale, timeZone: "Africa/Porto-Novo" };
          const save = async (name: string, content: EmailContent) => {
            const html = await render(createElement(models[model], { theme, content, locale }));
            writeFileSync(
              join(folder, `${model}-${name}-${kind}-${locale}.html`),
              `<!--${content.code ?? ""}|${theme.name}-->${html}`,
            );
          };
          for (const id of Object.keys(contents) as ContentId[])
            await save(
              id,
              (contents[id] as (props: object, c: object) => EmailContent)(
                examples[locale][id],
                context,
              ),
            );
          for (const code of CODES)
            await save(
              `code-${code}`,
              contents["verification-code"](
                {
                  ...examples[locale]["verification-code"],
                  code,
                  email: "prenom.nomdefamille@entreprise.example",
                },
                context,
              ),
            );
        }
    const script = join(import.meta.dir, "../../../scripts/measure-phones.mjs");
    const run = spawnSync("node", [script, folder], { encoding: "utf8", maxBuffer: 1 << 24 });
    if (run.status !== 0) throw new Error(run.stderr);
    found = JSON.parse(run.stdout) as string[];
  }, 120_000);
  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  test.each(MODELS)("%s", (model) => {
    expect(found.filter((problem) => problem.startsWith(`${model}-`))).toEqual([]);
  });
});
