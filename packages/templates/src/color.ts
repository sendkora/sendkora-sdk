export type Hex = `#${string}`;

export const INK: Hex = "#0A0A0A";
export const WHITE: Hex = "#FFFFFF";

/** `#abc` or `#aabbcc`, any case → `#AABBCC`; anything else → null. */
export function parseHex(value: string): Hex | null {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim());
  if (!match?.[1]) return null;
  const digits = match[1].length === 3 ? [...match[1]].map((d) => d + d).join("") : match[1];
  return `#${digits.toUpperCase()}`;
}

const channels = (hex: Hex): [number, number, number] => [
  Number.parseInt(hex.slice(1, 3), 16),
  Number.parseInt(hex.slice(3, 5), 16),
  Number.parseInt(hex.slice(5, 7), 16),
];

// WCAG 2.x relative luminance.
function luminance(hex: Hex): number {
  const [r, g, b] = channels(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: Hex, b: Hex): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** White or ink, whichever reads better on `bg`; pure black on the mid tones where neither reaches 4.5:1. */
export function readableOn(bg: Hex): Hex {
  const best = contrastRatio(bg, WHITE) >= contrastRatio(bg, INK) ? WHITE : INK;
  return contrastRatio(bg, best) >= 4.5 ? best : "#000000";
}

/** Mixes `a` towards `b` by `t` (0 → a, 1 → b). */
export function mix(a: Hex, b: Hex, t: number): Hex {
  const ca = channels(a);
  const cb = channels(b);
  const out = ca.map((c, i) => Math.round(c + ((cb[i] ?? c) - c) * t));
  return `#${out
    .map((c) => c.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase()}`;
}
