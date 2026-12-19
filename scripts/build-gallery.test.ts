import { expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const gallery = join(import.meta.dir, "..", "gallery");
const MODELS = ["letter", "card", "ticket", "console", "editorial"];

test("gallery has every model and content", () => {
  const index = readFileSync(join(gallery, "index.html"), "utf8");
  for (const id of MODELS) expect(index).toContain(`bunx @sendkora/cli use ${id}`);
  expect(statSync(join(gallery, "index.html")).size).toBeLessThan(100_000);
  const files = MODELS.flatMap((m) =>
    readdirSync(join(gallery, "e", m)).map((f) => join(gallery, "e", m, f)),
  );
  expect(files).toHaveLength(5 * 6 * 4 * 2);
  for (const file of files) expect(statSync(file).size).toBeLessThan(60_000);
  for (const id of MODELS)
    expect(statSync(join(gallery, "images", `${id}.png`)).size).toBeGreaterThan(0);
});

test("the dark files show the dark palette without the media query", () => {
  const dark = readFileSync(join(gallery, "e", "card", "magic-link-nuvia-dark.html"), "utf8");
  expect(dark).not.toContain("prefers-color-scheme");
  expect(dark).toContain("@media all{");
});
