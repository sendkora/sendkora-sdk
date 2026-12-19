import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ModelId, ThemeInput } from "@sendkora/templates";

export const CONFIG_FILES = ["sendkora.config.ts", "sendkora.config.mts", "sendkora.config.js"];

export function findConfig(cwd: string): string | null {
  const file = CONFIG_FILES.find((name) => existsSync(join(cwd, name)));
  return file ? join(cwd, file) : null;
}

/** The source of a new sendkora.config.ts. */
export function configSource(id: ModelId, theme: ThemeInput): string {
  const lines = Object.entries(theme)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `    ${key}: ${JSON.stringify(value)},`);
  return [
    'import { defineConfig } from "@sendkora/templates";',
    "",
    "export default defineConfig({",
    `  template: ${JSON.stringify(id)},`,
    "  theme: {",
    ...lines,
    "  },",
    '  locale: "en",',
    "});",
    "",
  ].join("\n");
}

const TEMPLATE_LINE = /(\btemplate\s*:\s*)("[^"\n]*"|'[^'\n]*'|`[^`\n]*`|[A-Za-z_$][\w$.]*)/;
const ANCHOR = /defineConfig\(\s*\{[ \t]*\r?\n?([ \t]*)/;

/**
 * Sets `template` in an existing config and leaves every other byte alone, or creates the file.
 * Returns null when the file has no `defineConfig({` to put the line in.
 */
export function writeTemplate(
  path: string,
  id: ModelId,
  theme: ThemeInput = { name: "App", brand: "#0A0A0A" },
): "created" | "updated" | null {
  if (!existsSync(path)) {
    writeFileSync(path, configSource(id, theme));
    return "created";
  }
  const source = readFileSync(path, "utf8");
  const existing = TEMPLATE_LINE.exec(source);
  if (existing) {
    const value = existing[2] ?? "";
    const quote = /^["'`]/.test(value) ? (value[0] as string) : '"';
    const next = source.replace(TEMPLATE_LINE, `$1${quote}${id}${quote}`);
    writeFileSync(path, next);
    return "updated";
  }
  const anchor = ANCHOR.exec(source);
  if (!anchor) return null;
  const indent = anchor[1] || "  ";
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const at = (anchor.index ?? 0) + anchor[0].length - (anchor[1]?.length ?? 0);
  const line = `${indent}template: ${JSON.stringify(id)},${eol}`;
  writeFileSync(path, source.slice(0, at) + line + source.slice(at));
  return "updated";
}
