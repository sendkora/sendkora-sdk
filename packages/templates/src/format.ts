export type Locale = "en" | "fr";

/** `482913` → `482 913`: easier to read and type. Other codes stay as they are. */
export function groupCode(code: string): string {
  return /^\d{6}$|^\d{9}$/.test(code) ? (code.match(/\d{3}/g) ?? [code]).join(" ") : code;
}

export function formatDateTime(date: Date, locale: Locale, timeZone: string): string {
  return new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
    timeZoneName: "short",
  }).format(date);
}

/** "AL" for "Atelier Lumière", "NU" for "Nuvia". */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters =
    words.length > 1 ? words.slice(0, 2).map((w) => w[0]) : [...(words[0] ?? "")].slice(0, 2);
  return letters.join("").toUpperCase();
}

export const plural = (n: number, one: string, many: string): string =>
  `${n} ${n === 1 ? one : many}`;
