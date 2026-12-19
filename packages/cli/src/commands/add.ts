import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import type { Io } from "../cli.ts";
import { findConfig } from "../config.ts";
import { emailsDir } from "../load.ts";
import { isModelId, unknownTemplate } from "./use.ts";

const RELATIVE_IMPORT = /import\s+(type\s+)?\{([^}]*)\}\s*from\s*"\.\.?\/[^"]*";?[ \t]*\r?\n?/g;

/** The model's source, importing @sendkora/templates instead of the package's own files. */
export function localize(source: string, name: string): string {
  const names: string[] = [];
  let at = -1;
  const rest = source.replace(
    RELATIVE_IMPORT,
    (match, typeOnly: string | undefined, list: string, offset: number) => {
      if (at < 0) at = offset;
      for (const raw of list.split(",")) {
        const spec = raw.trim();
        if (spec) names.push(typeOnly && !spec.startsWith("type ") ? `type ${spec}` : spec);
      }
      return "";
    },
  );
  const sorted = [...new Set(names)].sort((a, b) =>
    a.replace(/^type /, "").localeCompare(b.replace(/^type /, "")),
  );
  const oneLine = `import { ${sorted.join(", ")} } from "@sendkora/templates";\n`;
  const statement =
    oneLine.length <= 100
      ? oneLine
      : `import {\n${sorted.map((s) => `  ${s},`).join("\n")}\n} from "@sendkora/templates";\n`;
  const merged = at < 0 ? rest : rest.slice(0, at) + statement + rest.slice(at);
  const header = "// Copied from @sendkora/templates (MIT). This file is yours: change anything.\n";
  return header + merged.replace(`export function ${name}(`, `export function ${name}Email(`);
}

function modelsDir(): string {
  // dist/index.js → package root; src/models ships in the package for this command.
  const entry = fileURLToPath(import.meta.resolve("@sendkora/templates"));
  return join(dirname(dirname(entry)), "src", "models");
}

/** Copies a model into the app so it can be changed freely. */
export function add(id: string | undefined, force: boolean, io: Io): number {
  if (!id || !isModelId(id)) {
    io.err(id ? unknownTemplate(id) : "Usage: sendkora add <template> [--force]");
    return 1;
  }
  const config = findConfig(io.cwd);
  const target = join(io.cwd, emailsDir(config), `${id}.tsx`);
  const shown = relative(io.cwd, target).replaceAll("\\", "/");
  if (existsSync(target) && !force) {
    io.err(`${shown} already exists. Add --force to replace it.`);
    return 1;
  }
  const name = id[0]?.toUpperCase() + id.slice(1);
  const source = readFileSync(join(modelsDir(), `${id}.tsx`), "utf8");
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, localize(source, name));
  const from = `./${shown.replace(/\.tsx$/, "")}`;
  io.out(`Created ${shown}. To use it, in sendkora.config.ts:`);
  io.out(`  import { ${name}Email } from "${from}";`);
  io.out(`  template: ${name}Email,`);
  return 0;
}
