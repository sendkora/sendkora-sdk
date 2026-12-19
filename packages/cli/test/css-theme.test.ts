import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readCssTheme, toHex } from "../src/css-theme.ts";

const fixture = (name: string) => join(import.meta.dir, "fixtures", name);

describe("toHex", () => {
  test("converts the colour syntaxes of shadcn and Tailwind", () => {
    expect(toHex("oklch(0.205 0 0)")).toBe("#171717");
    expect(toHex("222.2 47.4% 11.2%")).toBe("#0F172A");
    expect(toHex("hsl(222.2 47.4% 11.2%)")).toBe("#0F172A");
    expect(toHex("#1d4ed8")).toBe("#1D4ED8");
    expect(toHex("rgb(29, 78, 216)")).toBe("#1D4ED8");
  });

  test("returns null for what it cannot resolve", () => {
    expect(toHex("var(--blue-600)")).toBeNull();
    expect(toHex("color-mix(in oklab, red 50%, blue)")).toBeNull();
    expect(toHex("banana")).toBeNull();
  });
});

describe("readCssTheme", () => {
  test("reads a shadcn v4 stylesheet in oklch", () => {
    const { theme, source, skipped } = readCssTheme(fixture("shadcn-v4"));
    expect(source).toBe("src/styles.css");
    expect(theme.brand).toBe("#171717");
    expect(theme.brandForeground).toBe("#FAFAFA");
    expect(theme.brandOnDark).toBe("#E5E5E5");
    expect(theme.radius).toBe(10);
    expect(theme.fontBody).toBe('"Inter", sans-serif');
    expect(skipped).toEqual([]);
  });

  test("reads a shadcn v3 stylesheet in bare hsl", () => {
    const { theme, source } = readCssTheme(fixture("shadcn-v3"));
    expect(source).toBe("app/globals.css");
    expect(theme.brand).toBe("#0F172A");
    expect(theme.radius).toBe(8);
  });

  test("skips a value it cannot convert, without throwing", () => {
    const dir = mkdtempSync(join(tmpdir(), "sk-css-"));
    mkdirSync(join(dir, "src"));
    writeFileSync(
      join(dir, "src", "index.css"),
      ":root { --primary: color-mix(in oklab, var(--blue) 80%, black); --radius: 6px; }",
    );
    const { theme, skipped } = readCssTheme(dir);
    expect(theme.brand).toBeUndefined();
    expect(theme.radius).toBe(6);
    expect(skipped).toEqual(["--primary"]);
  });

  test("an app without a stylesheet gets an empty theme", () => {
    const { theme, source } = readCssTheme(mkdtempSync(join(tmpdir(), "sk-css-")));
    expect(theme).toEqual({});
    expect(source).toBeUndefined();
  });
});
