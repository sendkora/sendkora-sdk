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

test("edge runtimes get the real entry, a browser bundle the one that throws", async () => {
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const entry = manifest.exports["."] as Record<string, string>;
  // How Node and bundlers pick: the first key of the map that is among the active conditions.
  const resolve = (conditions: string[]) =>
    Object.entries(entry).find(
      ([key]) => key !== "types" && (conditions.includes(key) || key === "default"),
    )?.[1];
  expect(resolve(["workerd", "worker", "browser", "import"])).toBe("./dist/index.js"); // Cloudflare (wrangler)
  expect(resolve(["edge-light", "browser", "import"])).toBe("./dist/index.js"); // Next.js / Vercel edge
  expect(resolve(["deno", "import"])).toBe("./dist/index.js");
  expect(resolve(["browser", "import"])).toBe("./dist/browser.js");
  expect(resolve(["node", "import"])).toBe("./dist/index.js");
});
