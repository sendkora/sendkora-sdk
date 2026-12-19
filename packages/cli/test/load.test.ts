import { describe, expect, test } from "bun:test";
import { explainLoadError } from "../src/load.ts";

function nodeError(code: string): Error {
  return Object.assign(new Error(`Cannot find module 'emails/card'`), { code });
}

describe("explainLoadError", () => {
  test("under Node, a copied .tsx model that cannot load gets the --bun advice", () => {
    for (const code of ["ERR_MODULE_NOT_FOUND", "ERR_UNKNOWN_FILE_EXTENSION"]) {
      const out = explainLoadError(nodeError(code), "doctor", false) as Error;
      expect(out.message).toContain("bunx --bun @sendkora/cli doctor");
    }
  });

  test("under Bun, or for another error, the original error stays", () => {
    const missing = nodeError("ERR_MODULE_NOT_FOUND");
    expect(explainLoadError(missing, "doctor", true)).toBe(missing);
    const other = new Error("boom");
    expect(explainLoadError(other, "doctor", false)).toBe(other);
  });
});
