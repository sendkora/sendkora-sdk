import { contrastRatio, type Hex, INK, mix, parseHex, readableOn, WHITE } from "./color.ts";

export const SYSTEM_FONTS =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

/** The dark background every dark palette sits on. */
const NIGHT: Hex = "#0B0B0C";

export interface ThemeLogo {
  /**
   * Address of a PNG your app serves, ideally twice the displayed size: https, or
   * `http://localhost` while developing. Never attach the logo to the email.
   */
  src: string;
  /** Version for dark backgrounds. */
  srcDark?: string;
  width: number;
  height: number;
  alt?: string;
}

export interface ThemeInput {
  name: string;
  brand: string;
  brandForeground?: string;
  brandOnDark?: string;
  accent?: string;
  accentOnDark?: string;
  tint?: string;
  radius?: number;
  fontHeading?: string;
  fontBody?: string;
  /** Stylesheet URL for the web fonts (Apple Mail and iOS load it; Gmail and Outlook do not). */
  fontUrl?: string;
  address?: string;
  domain?: string;
  logo?: ThemeLogo;
}

export interface Theme {
  name: string;
  brand: Hex;
  brandForeground: Hex;
  brandOnDark: Hex;
  accent: Hex;
  accentOnDark: Hex;
  tint: Hex;
  radius: number;
  fontHeading: string;
  fontBody: string;
  fontUrl?: string;
  address: string;
  domain: string;
  logo?: ThemeLogo;
}

const color = (field: string, value: string): Hex =>
  parseHex(value) ?? fail(`Theme color "${field}" must be a hex color like #1D4ED8.`);

function fail(message: string): never {
  throw new Error(message);
}

// Gmail and Outlook ignore web fonts: the stack must end on fonts every system has.
function withFallback(font: string | undefined): string {
  if (!font?.trim()) return SYSTEM_FONTS;
  return /(^|,)\s*(serif|sans-serif|monospace|system-ui)\s*$/i.test(font)
    ? font
    : `${font}, ${SYSTEM_FONTS}`;
}

/** Lightens `hex` until it reads on the dark background. */
function onDark(hex: Hex): Hex {
  for (let t = 0; t <= 1; t += 0.1) {
    const candidate = mix(hex, "#FAFAFA", t);
    if (contrastRatio(candidate, NIGHT) >= 4.5) return candidate;
  }
  return "#FAFAFA";
}

function checkUrl(field: string, url: string | undefined): void {
  if (url !== undefined && !/^https:\/\/[^\s]+$/i.test(url))
    fail(`Theme ${field} must be an absolute https URL: emails cannot load relative paths.`);
}

/** An address only this computer can open: fine for Mailpit, useless in a real mailbox. */
export const isLocalUrl = (url: string): boolean =>
  /^http:\/\/(localhost|127\.0\.0\.1|\[::1\]|[\w-]+\.localhost)(:\d+)?\//i.test(url);

function checkLogoUrl(field: string, url: string | undefined): void {
  if (url !== undefined && !isLocalUrl(url) && !/^https:\/\/[^\s]+$/i.test(url))
    fail(
      `Theme ${field} must be an absolute https URL (http://localhost while developing): serve the PNG from your app, never attach it.`,
    );
}

/** Validates a theme and fills every missing value from the brand colour. */
export function defineTheme(input: ThemeInput): Theme {
  if (!input?.name?.trim()) fail("Theme name is required.");
  const brand = color("brand", input.brand ?? "");
  const brandOnDark = input.brandOnDark ? color("brandOnDark", input.brandOnDark) : onDark(brand);
  const accent = input.accent ? color("accent", input.accent) : brand;
  checkLogoUrl("logo.src", input.logo?.src);
  checkLogoUrl("logo.srcDark", input.logo?.srcDark);
  if (input.fontUrl !== undefined) checkUrl("fontUrl", input.fontUrl);
  const body = withFallback(input.fontBody);
  return {
    name: input.name.trim(),
    brand,
    brandForeground: input.brandForeground
      ? color("brandForeground", input.brandForeground)
      : readableOn(brand),
    brandOnDark,
    accent,
    accentOnDark: input.accentOnDark
      ? color("accentOnDark", input.accentOnDark)
      : input.accent
        ? onDark(accent)
        : brandOnDark,
    tint: input.tint ? color("tint", input.tint) : mix(brand, WHITE, 0.93),
    radius: Math.max(0, Math.min(24, Math.round(input.radius ?? 8))),
    fontHeading: input.fontHeading ? withFallback(input.fontHeading) : body,
    fontBody: body,
    ...(input.fontUrl ? { fontUrl: input.fontUrl } : {}),
    address: input.address?.trim() ?? "",
    domain: input.domain?.trim() ?? "",
    ...(input.logo ? { logo: input.logo } : {}),
  };
}

const ASSETS =
  "https://raw.githubusercontent.com/sendkora/sendkora-sdk/main/packages/templates/assets";

/** Sendkora's own brand: for the gallery, the README and examples, never an app's default. */
export const sendkoraTheme: Theme = defineTheme({
  name: "Sendkora",
  brand: "#0A0A0A",
  brandForeground: "#FFFFFF",
  brandOnDark: "#FAFAFA",
  accent: "#C27400",
  accentOnDark: "#F2B13A",
  tint: "#F4F4F5",
  radius: 8,
  fontHeading: "'Instrument Sans'",
  fontBody: "Inter",
  fontUrl:
    "https://fonts.googleapis.com/css2?family=Inter:wght@400;600&family=Instrument+Sans:wght@500;600&display=swap",
  address: "Aetrix Lab SARL",
  domain: "sendkora.com",
  logo: {
    src: `${ASSETS}/sendkora-logo-color.png`,
    srcDark: `${ASSETS}/sendkora-logo-ondark.png`,
    width: 136,
    height: 24,
    alt: "Sendkora",
  },
});

export interface Palette {
  paper: Hex;
  canvas: Hex;
  card: Hex;
  panel: Hex;
  surface: Hex;
  heading: Hex;
  text: Hex;
  muted: Hex;
  line: Hex;
  brand: Hex;
  brandFg: Hex;
  /** Brand colour used as text (links, numbers): falls back to ink when the brand is too light. */
  brandInk: Hex;
  accent: Hex;
}

/** The colours a model paints with, from the design's light and dark palettes. */
export function palette(theme: Theme, scheme: "light" | "dark"): Palette {
  if (scheme === "dark")
    return {
      paper: "#121214",
      canvas: NIGHT,
      card: "#18181B",
      panel: "#232327",
      surface: "#1C1C20",
      heading: "#FAFAFA",
      text: "#D4D4D8",
      muted: "#A1A1AA",
      line: "#2E2E33",
      brand: theme.brandOnDark,
      brandFg: readableOn(theme.brandOnDark) === WHITE ? "#FAFAFA" : NIGHT,
      brandInk: theme.brandOnDark,
      accent: theme.accentOnDark,
    };
  return {
    paper: WHITE,
    canvas: theme.tint,
    card: WHITE,
    panel: theme.tint,
    surface: "#F4F4F5",
    heading: INK,
    text: "#3F3F46",
    muted: "#52525B",
    line: "#E4E4E7",
    brand: theme.brand,
    brandFg: theme.brandForeground,
    brandInk: contrastRatio(theme.brand, WHITE) >= 4.5 ? theme.brand : INK,
    accent: theme.accent,
  };
}
