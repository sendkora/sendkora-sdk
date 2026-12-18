// Ships the agent docs inside @sendkora/core (node_modules/@sendkora/core/integrate.md).
// The copies are gitignored: llms.txt and docs/agents/integrate.md stay the only sources.
import { copyFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
const copy = (from: string, to: string) => copyFileSync(new URL(from, root), new URL(to, root));

copy("llms.txt", "packages/core/llms.txt");
copy("docs/agents/integrate.md", "packages/core/integrate.md");
