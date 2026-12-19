import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import type { SendkoraConfig } from "@sendkora/templates";

/** Node strips TypeScript types from 22.18; Bun always does. */
function canImportTs(): boolean {
  if (process.versions.bun) return true;
  const [major = 0, minor = 0] = process.versions.node.split(".").map(Number);
  return major > 22 || (major === 22 && minor >= 18);
}

export async function loadConfig(path: string, command: string): Promise<SendkoraConfig> {
  if (/\.m?ts$/.test(path) && !canImportTs())
    throw new Error(
      `Loading sendkora.config.ts needs Bun or Node 22.18+. Run: bunx --bun @sendkora/cli ${command}`,
    );
  let mod: { default?: SendkoraConfig };
  try {
    mod = (await import(pathToFileURL(path).href)) as { default?: SendkoraConfig };
  } catch (error) {
    throw explainLoadError(error, command, Boolean(process.versions.bun));
  }
  if (!mod.default)
    throw new Error(`${path} has no default export: export default defineConfig({ ... }).`);
  return mod.default;
}

/** Reads emailsDir from the file's text, so `add` works without loading TypeScript. */
export function emailsDir(path: string | null): string {
  if (!path) return "emails";
  return (
    /\bemailsDir\s*:\s*["'`]([^"'`\n]+)["'`]/.exec(readFileSync(path, "utf8"))?.[1] ?? "emails"
  );
}

/** Node strips types but cannot import a copied `.tsx` model (no JSX, no extensionless imports). */
export function explainLoadError(error: unknown, command: string, isBun: boolean): unknown {
  const code = (error as { code?: unknown } | null)?.code;
  if (isBun || (code !== "ERR_MODULE_NOT_FOUND" && code !== "ERR_UNKNOWN_FILE_EXTENSION"))
    return error;
  return new Error(
    `Node cannot load sendkora.config.ts with a copied model (.tsx). Run: bunx --bun @sendkora/cli ${command}`,
    { cause: error },
  );
}
