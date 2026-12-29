import { describe, expect, test } from "bun:test";
import { contrastRatio, readableOn } from "../src/color.ts";
import { defineTheme, palette, SYSTEM_FONTS, sendkoraTheme } from "../src/theme.ts";

describe("defineTheme", () => {
  test("normalises the brand colour and picks a readable button text", () => {
    const theme = defineTheme({ name: "Nuvia", brand: "#1d4ed8" });
    expect(theme.brand).toBe("#1D4ED8");
    expect(theme.brandForeground).toBe("#FFFFFF");
  });

  test("a light brand colour gets dark button text with enough contrast", () => {
    const theme = defineTheme({ name: "X", brand: "#F2B13A" });
    expect(theme.brandForeground).toBe("#0A0A0A");
    expect(contrastRatio(theme.brand, theme.brandForeground)).toBeGreaterThanOrEqual(4.5);
  });

  test("rejects a colour that is not hex", () => {
    expect(() => defineTheme({ name: "X", brand: "blue" })).toThrow(
      'Theme color "brand" must be a hex color like #1D4ED8.',
    );
  });

  test("ends every font with the system stack", () => {
    const theme = defineTheme({ name: "X", brand: "#1D4ED8", fontBody: "Inter" });
    expect(theme.fontBody).toBe(`Inter, ${SYSTEM_FONTS}`);
    expect(
      defineTheme({ name: "X", brand: "#1D4ED8", fontHeading: "Georgia, serif" }).fontHeading,
    ).toBe("Georgia, serif");
  });

  test("rejects a relative logo path", () => {
    expect(() =>
      defineTheme({
        name: "X",
        brand: "#1D4ED8",
        logo: { src: "/logo.png", width: 120, height: 24 },
      }),
    ).toThrow("Theme logo.src must be an absolute https URL");
  });

  test("a logo is an address: https, or this computer while developing", () => {
    const logo = (src: string) =>
      defineTheme({ name: "X", brand: "#1D4ED8", logo: { src, width: 120, height: 24 } }).logo?.src;
    for (const src of [
      "https://x.example/logo.png",
      "http://localhost:3000/email/logo.png",
      "http://127.0.0.1:3000/logo.png",
      "http://app.localhost/logo.png",
    ])
      expect(logo(src)).toBe(src);
    for (const src of [
      "cid:logo",
      "data:image/png;base64,aGk=",
      "http://x.example/logo.png",
      "http://localhost.x.example/logo.png",
    ])
      expect(() => logo(src)).toThrow("never attach it");
  });

  test("the brand colour on dark backgrounds stays readable", () => {
    const theme = defineTheme({ name: "X", brand: "#0A0A0A" });
    expect(contrastRatio(theme.brandOnDark, "#0B0B0C")).toBeGreaterThanOrEqual(4.5);
  });
});

describe("colours", () => {
  test("ink on paper matches the brandmark contrast", () => {
    expect(contrastRatio("#0A0A0A", "#FFFFFF")).toBeCloseTo(19.8, 1);
  });

  test("readableOn picks white or ink", () => {
    expect(readableOn("#1D4ED8")).toBe("#FFFFFF");
    expect(readableOn("#F2B13A")).toBe("#0A0A0A");
  });

  test("readableOn reaches 4.5:1 on mid greys, where neither white nor ink does", () => {
    for (let v = 0x60; v <= 0x90; v++) {
      const h = v.toString(16).padStart(2, "0");
      const bg = `#${h}${h}${h}` as const;
      expect(contrastRatio(bg, readableOn(bg))).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("sendkoraTheme and palette", () => {
  test("Sendkora brand values", () => {
    expect(sendkoraTheme).toMatchObject({
      name: "Sendkora",
      brand: "#0A0A0A",
      accent: "#C27400",
      accentOnDark: "#F2B13A",
      radius: 8,
    });
    expect(sendkoraTheme.logo?.src).toStartWith("https://");
  });

  test("a light brand colour is never used as link text on white", () => {
    const light = palette(defineTheme({ name: "X", brand: "#F2B13A" }), "light");
    expect(contrastRatio(light.brandInk, light.paper)).toBeGreaterThanOrEqual(4.5);
  });

  test("dark palette never uses pure white or pure black", () => {
    const dark = palette(sendkoraTheme, "dark");
    expect(Object.values(dark)).not.toContain("#FFFFFF");
    expect(Object.values(dark)).not.toContain("#000000");
  });
});
