import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type Hex, parseHex, type ThemeInput } from "@sendkora/templates";

/** Where shadcn, Next.js, Vite and React Router apps keep their theme variables, in this order. */
export const CSS_FILES = [
  "src/styles.css",
  "app/globals.css",
  "src/app/globals.css",
  "styles/globals.css",
  "src/index.css",
  "app/app.css",
];

const clamp = (n: number) => Math.min(1, Math.max(0, n));

function rgbToHex(r: number, g: number, b: number): Hex {
  const part = (n: number) =>
    Math.round(clamp(n) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${part(r)}${part(g)}${part(b)}`.toUpperCase() as Hex;
}

/** "50%" → 0.5, "0.5" → 0.5 when the unit is a fraction. */
function amount(token: string, percentOf = 1): number {
  return token.endsWith("%")
    ? (Number.parseFloat(token) / 100) * percentOf
    : Number.parseFloat(token);
}

function hsl(h: number, s: number, l: number): Hex {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return rgbToHex(f(0), f(8), f(4));
}

// OKLCH → OKLab → linear sRGB → sRGB (Björn Ottosson's matrices).
function oklch(l: number, c: number, h: number): Hex {
  const rad = (h * Math.PI) / 180;
  const a = c * Math.cos(rad);
  const b = c * Math.sin(rad);
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const gamma = (x: number) => (x <= 0.0031308 ? 12.92 * x : 1.055 * clamp(x) ** (1 / 2.4) - 0.055);
  return rgbToHex(
    gamma(4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_),
    gamma(-1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_),
    gamma(-0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_),
  );
}

/** A CSS colour as #RRGGBB, or null for what needs the browser (var(), color-mix(), names). */
export function toHex(cssValue: string): Hex | null {
  const value = cssValue.trim().toLowerCase();
  if (value.startsWith("#")) return parseHex(value);
  const fn = /^(rgb|rgba|hsl|hsla|oklch)\(([^()]*)\)$/.exec(value);
  // shadcn v3 keeps bare HSL channels: "222.2 47.4% 11.2%".
  const name = fn ? fn[1] : /^[\d.]+\s+[\d.]+%\s+[\d.]+%$/.test(value) ? "hsl" : null;
  const args = (fn ? (fn[2] ?? "") : value).split(/[\s,/]+/).filter(Boolean);
  const [x, y, z] = args;
  if (!name || x === undefined || y === undefined || z === undefined) return null;
  if (args.slice(0, 3).some((t) => !/^-?[\d.]+(%|deg)?$/.test(t))) return null;
  if (name.startsWith("rgb"))
    return rgbToHex(amount(x, 255) / 255, amount(y, 255) / 255, amount(z, 255) / 255);
  if (name.startsWith("hsl")) return hsl(Number.parseFloat(x), amount(y), amount(z));
  return oklch(amount(x), amount(y, 0.4), Number.parseFloat(z));
}

function block(css: string, selector: string): Map<string, string> {
  const vars = new Map<string, string>();
  const pattern = new RegExp(
    `(?:^|[\\s},;])${selector.replace(".", "\\.")}\\s*\\{([^{}]*)\\}`,
    "g",
  );
  for (const match of css.matchAll(pattern))
    for (const [, name, value] of (match[1] ?? "").matchAll(/--([\w-]+)\s*:\s*([^;]+);?/g))
      if (name && value) vars.set(`--${name}`, value.trim());
  return vars;
}

function radius(value: string): number | null {
  const n = Number.parseFloat(value);
  if (Number.isNaN(n)) return null;
  if (/rem$/.test(value)) return Math.round(n * 16);
  if (/px$/.test(value) || /^[\d.]+$/.test(value)) return Math.round(n);
  return null;
}

export interface CssTheme {
  theme: Partial<ThemeInput>;
  /** The stylesheet the values came from, relative to the app. */
  source?: string;
  /** Variables that were found but could not be converted. */
  skipped: string[];
}

/** Reads --primary, --primary-foreground, --radius and --font-* from the app's stylesheet. */
export function readCssTheme(cwd: string): CssTheme {
  const source = CSS_FILES.find((file) => existsSync(join(cwd, file)));
  if (!source) return { theme: {}, skipped: [] };
  const css = readFileSync(join(cwd, source), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const root = block(css, ":root");
  const dark = block(css, ".dark");
  const themeVars = block(css, "@theme inline");
  for (const [k, v] of block(css, "@theme")) themeVars.set(k, v);
  const theme: Partial<ThemeInput> = {};
  const skipped: string[] = [];
  const colour = (
    vars: Map<string, string>,
    name: string,
    key: "brand" | "brandForeground" | "brandOnDark",
  ) => {
    const raw = vars.get(name);
    if (raw === undefined) return;
    const hex = toHex(raw);
    if (hex) theme[key] = hex;
    else if (!skipped.includes(name)) skipped.push(name);
  };
  colour(root, "--primary", "brand");
  colour(root, "--primary-foreground", "brandForeground");
  colour(dark, "--primary", "brandOnDark");
  const r = root.get("--radius");
  if (r !== undefined) {
    const px = radius(r);
    if (px === null) skipped.push("--radius");
    else theme.radius = px;
  }
  const font = (name: string, key: "fontHeading" | "fontBody") => {
    const raw = root.get(name) ?? themeVars.get(name);
    if (raw === undefined) return;
    if (raw.includes("var(")) skipped.push(name);
    else theme[key] = raw;
  };
  font("--font-heading", "fontHeading");
  font("--font-sans", "fontBody");
  return { theme, source, skipped };
}
