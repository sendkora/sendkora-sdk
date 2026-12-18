import { defineConfig } from "tsdown";

// One entry per provider: an app loads only the providers it imports.
export default defineConfig({
  entry: ["src/index.ts", "src/browser.ts", "src/providers/test.ts"],
});
