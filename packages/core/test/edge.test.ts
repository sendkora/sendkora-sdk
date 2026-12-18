import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");

test("core never imports a node built-in outside the SMTP provider", () => {
  const files = [...new Bun.Glob("src/**/*.ts").scanSync({ cwd: root })];
  const offenders = files.filter(
    (file) =>
      !file.endsWith("smtp.ts") && /from\s+["']node:/.test(readFileSync(join(root, file), "utf8")),
  );
  expect(files.length).toBeGreaterThan(0);
  expect(offenders).toEqual([]);
});

test("the browser entry throws a clear message", async () => {
  await expect(import("../src/browser.ts")).rejects.toThrow(/server only/);
});
