import { catalog } from "@sendkora/templates";
import type { Io } from "../cli.ts";

/** Lists the models; `--json` prints the whole catalog for agents and scripts. */
export function templates(json: boolean, io: Io): number {
  if (json) {
    io.out(JSON.stringify(catalog, null, 2));
    return 0;
  }
  const width = Math.max(...catalog.models.map((m) => m.id.length));
  for (const m of catalog.models) {
    io.out(`${m.id.padEnd(width)}  ${m.description.en}`);
    io.out(`${" ".repeat(width)}  bunx @sendkora/cli use ${m.id}`);
  }
  io.out("");
  io.out("Gallery: https://sendkora.github.io/sendkora-sdk/");
  return 0;
}
