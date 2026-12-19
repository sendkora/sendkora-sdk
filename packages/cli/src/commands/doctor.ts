import { createRequire } from "node:module";
import { join } from "node:path";
import {
  contrastRatio,
  defineTheme,
  models,
  type SendkoraConfig,
  type Theme,
} from "@sendkora/templates";
import type { Io } from "../cli.ts";
import { findConfig } from "../config.ts";
import { loadConfig } from "../load.ts";
import { MAILPIT, mailpitAnswers } from "./preview.ts";
import { unknownTemplate } from "./use.ts";

type Mark = "✓" | "!" | "✗";

/** One line per check; exit code 1 when any check fails. */
export async function doctor(io: Io): Promise<number> {
  let failed = false;
  const line = (mark: Mark, label: string, detail: string) => {
    if (mark === "✗") failed = true;
    io.out(`${mark} ${label.padEnd(14)}${detail}`);
  };

  const path = findConfig(io.cwd);
  let config: SendkoraConfig | undefined;
  if (!path)
    line("!", "Configuration", "no sendkora.config.ts. Run: bunx @sendkora/cli use <template>");
  else
    try {
      config = await loadConfig(path, "doctor");
      line("✓", "Configuration", path.slice(io.cwd.length + 1));
    } catch (error) {
      line("✗", "Configuration", (error as Error).message);
    }

  if (config) {
    const t = config.template;
    if (typeof t === "function") line("✓", "Template", `your own model (${t.name || "anonymous"})`);
    else if (t in models) line("✓", "Template", t);
    else line("✗", "Template", unknownTemplate(String(t)));

    let theme: Theme | undefined;
    try {
      // The logo gets its own line below; defineTheme would reject the whole theme for it.
      theme = defineTheme({ ...config.theme, logo: undefined });
    } catch (error) {
      line("✗", "Theme", (error as Error).message);
    }
    if (theme) {
      const ratio = contrastRatio(theme.brandForeground, theme.brand);
      const shown = `${(Math.floor(ratio * 10) / 10).toFixed(1)}:1`;
      if (ratio >= 4.5) line("✓", "Theme", `${theme.name}, button text ${shown} on ${theme.brand}`);
      else
        line(
          "!",
          "Theme",
          `${theme.name}: button text is ${shown} on ${theme.brand}, below 4.5:1. Remove brandForeground to get a readable one.`,
        );
      const logo = config.theme.logo;
      if (!logo) line("!", "Logo", "none: emails show a square with your initial");
      else if (!/^https:\/\//.test(logo.src) || (logo.srcDark && !/^https:\/\//.test(logo.srcDark)))
        line(
          "✗",
          "Logo",
          `${logo.src} must be an absolute https URL: emails cannot load anything else`,
        );
      else if (!(logo.width > 0 && logo.height > 0))
        line("✗", "Logo", "give logo.width and logo.height");
      else line("✓", "Logo", `${logo.src} (${logo.width}×${logo.height})`);
    }
  }

  try {
    createRequire(join(io.cwd, "package.json")).resolve("react-email");
    line("✓", "Renderer", "react-email");
  } catch {
    line("✗", "Renderer", "react-email not found. Run: bun add react-email");
  }

  if (await mailpitAnswers(MAILPIT, io.fetch ?? fetch)) line("✓", "Mailpit", MAILPIT);
  else line("!", "Mailpit", `not answering at ${MAILPIT} (needed by sendkora preview)`);

  io.out("");
  io.out("Provider and DNS checks come with sendkora domains.");
  return failed ? 1 : 0;
}
