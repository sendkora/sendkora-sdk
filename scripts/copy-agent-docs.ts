// Ships the agent docs inside @sendkora/core, templates and cli (node_modules/@sendkora/*/integrate.md).
// The copies are gitignored: llms.txt and docs/agents/integrate.md stay the only sources.
import { copyFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
const copy = (from: string, to: string) => copyFileSync(new URL(from, root), new URL(to, root));

for (const pkg of ["core", "templates", "cli"]) {
  copy("llms.txt", `packages/${pkg}/llms.txt`);
  copy("docs/agents/integrate.md", `packages/${pkg}/integrate.md`);
}
