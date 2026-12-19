import { describe, expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { catalog } from "@sendkora/templates";
import { run } from "../src/cli.ts";
import { findConfig, writeTemplate } from "../src/config.ts";

const fixture = (name: string) => join(import.meta.dir, "fixtures", name);

function copyOf(name: string): string {
  const dir = mkdtempSync(join(tmpdir(), "sk-cli-"));
  cpSync(fixture(name), dir, { recursive: true });
  return dir;
}

async function cli(argv: string[], cwd: string) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(argv, { cwd, out: (s) => out.push(s), err: (s) => err.push(s) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

describe("config file", () => {
  test("findConfig looks for .ts, .mts then .js", () => {
    const dir = mkdtempSync(join(tmpdir(), "sk-cli-"));
    expect(findConfig(dir)).toBeNull();
    writeFileSync(join(dir, "sendkora.config.js"), "");
    expect(findConfig(dir)).toBe(join(dir, "sendkora.config.js"));
    writeFileSync(join(dir, "sendkora.config.ts"), "");
    expect(findConfig(dir)).toBe(join(dir, "sendkora.config.ts"));
  });

  test("writeTemplate inserts the line after defineConfig({ when there is none", () => {
    const dir = mkdtempSync(join(tmpdir(), "sk-cli-"));
    const path = join(dir, "sendkora.config.ts");
    writeFileSync(
      path,
      'export default defineConfig({\n  theme: { name: "A", brand: "#111111" },\n});\n',
    );
    expect(writeTemplate(path, "card")).toBe("updated");
    expect(readFileSync(path, "utf8")).toBe(
      'export default defineConfig({\n  template: "card",\n  theme: { name: "A", brand: "#111111" },\n});\n',
    );
  });
});

describe("sendkora use", () => {
  test("creates the config from the app's CSS and says where the theme came from", async () => {
    const dir = copyOf("shadcn-v4");
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "nuvia" }));
    const { code, out } = await cli(["use", "card"], dir);
    expect(code).toBe(0);
    const config = readFileSync(join(dir, "sendkora.config.ts"), "utf8");
    expect(config).toContain('import { defineConfig } from "@sendkora/templates";');
    expect(config).toContain('template: "card"');
    expect(config).toContain('name: "Nuvia"');
    expect(config).toContain('brand: "#171717"');
    expect(config).toContain("radius: 10");
    expect(config).toContain('locale: "en"');
    expect(out).toContain("src/styles.css");
  });

  test("keeps a hand-written theme: only the template line changes", async () => {
    const dir = copyOf("hand-config");
    const path = join(dir, "sendkora.config.ts");
    const before = readFileSync(path, "utf8");
    const { code } = await cli(["use", "ticket"], dir);
    expect(code).toBe(0);
    expect(readFileSync(path, "utf8")).toBe(
      before.replace("template: 'letter'", "template: 'ticket'"),
    );
  });

  test("a config without defineConfig({ gets the line to add, and exit code 1", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sk-cli-"));
    writeFileSync(join(dir, "sendkora.config.ts"), "export default { theme };\n");
    const { code, err } = await cli(["use", "card"], dir);
    expect(code).toBe(1);
    expect(err).toContain('template: "card"');
  });

  test("an unknown id lists the five models", async () => {
    const { code, err } = await cli(["use", "nope"], mkdtempSync(join(tmpdir(), "sk-cli-")));
    expect(code).toBe(1);
    expect(err).toContain("letter, card, ticket, console, editorial");
  });

  test("a colour it cannot read is named, with the value kept instead", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sk-cli-"));
    mkdirSync(join(dir, "src"));
    writeFileSync(join(dir, "src", "index.css"), ":root { --primary: var(--blue-600); }");
    const { code, out } = await cli(["use", "letter"], dir);
    expect(code).toBe(0);
    expect(out).toContain("--primary");
    expect(readFileSync(join(dir, "sendkora.config.ts"), "utf8")).toContain('brand: "#0A0A0A"');
  });
});

describe("sendkora templates", () => {
  test("--json prints the catalog", async () => {
    const { code, out } = await cli(["templates", "--json"], process.cwd());
    expect(code).toBe(0);
    expect(JSON.parse(out)).toEqual(JSON.parse(JSON.stringify(catalog)));
  });

  test("lists the models with their command", async () => {
    const { out } = await cli(["templates"], process.cwd());
    for (const m of catalog.models) expect(out).toContain(`bunx @sendkora/cli use ${m.id}`);
  });
});
