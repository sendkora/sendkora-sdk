import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { catalog, type ModelId, type ThemeInput } from "@sendkora/templates";
import type { Io } from "../cli.ts";
import { CONFIG_FILES, findConfig, writeTemplate } from "../config.ts";
import { readCssTheme } from "../css-theme.ts";

const FALLBACK_BRAND = "#0A0A0A";
const IDS = catalog.models.map((m) => m.id);

export const unknownTemplate = (id: string) =>
  `Unknown template "${id}". Use one of: ${IDS.join(", ")}.`;

export const isModelId = (id: string): id is ModelId => (IDS as string[]).includes(id);

// "@acme/nuvia-app" → "Nuvia app": a readable default the owner can change.
function appName(cwd: string): string {
  let raw = basename(cwd);
  const pkg = join(cwd, "package.json");
  if (existsSync(pkg)) {
    try {
      const name = (JSON.parse(readFileSync(pkg, "utf8")) as { name?: unknown }).name;
      if (typeof name === "string" && name) raw = name.replace(/^@[^/]+\//, "");
    } catch {}
  }
  const words = raw.replace(/[-_]+/g, " ").trim() || "App";
  return words[0]?.toUpperCase() + words.slice(1);
}

/** Picks a model; creates sendkora.config.ts from the app's CSS when there is none. */
export function use(id: string | undefined, io: Io): number {
  if (!id || !isModelId(id)) {
    io.err(id ? unknownTemplate(id) : `Usage: sendkora use <${IDS.join("|")}>`);
    return 1;
  }
  const existing = findConfig(io.cwd);
  if (existing) {
    if (writeTemplate(existing, id) === null) {
      io.err(`${basename(existing)} has no defineConfig({ ... }). Add this line to its config:`);
      io.err(`  template: "${id}",`);
      return 1;
    }
    io.out(`${basename(existing)}: template is now "${id}". The theme was left as it is.`);
    return 0;
  }
  const css = readCssTheme(io.cwd);
  const theme: ThemeInput = { name: appName(io.cwd), brand: FALLBACK_BRAND, ...css.theme };
  writeTemplate(join(io.cwd, CONFIG_FILES[0] as string), id, theme);
  io.out(`Created ${CONFIG_FILES[0]} with template "${id}".`);
  io.out(
    css.source
      ? `Theme read from ${css.source}: brand ${theme.brand}${theme.radius === undefined ? "" : `, radius ${theme.radius}`}.`
      : `No stylesheet found: brand ${FALLBACK_BRAND}. Set your colours in the theme.`,
  );
  for (const name of css.skipped)
    io.out(
      `Could not read ${name}${name === "--primary" ? `: kept ${theme.brand}` : ""}. Set it by hand if needed.`,
    );
  io.out(
    `Check the name "${theme.name}" and add your logo (the address of a PNG your app serves) in the theme.`,
  );
  return 0;
}
