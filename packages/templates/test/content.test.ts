import { describe, expect, test } from "bun:test";
import {
  type ContentContext,
  custom,
  examples,
  invitation,
  magicLink,
  resetPassword,
  verificationCode,
  welcome,
} from "../src/content.ts";
import { formatDateTime, groupCode } from "../src/format.ts";
import { defineTheme } from "../src/theme.ts";

const theme = defineTheme({ name: "Nuvia", brand: "#1D4ED8" });
const fr: ContentContext = { theme, locale: "fr", timeZone: "UTC" };
const en: ContentContext = { theme, locale: "en", timeZone: "UTC" };

describe("format", () => {
  test("groups six and nine digit codes by three", () => {
    expect(groupCode("482913")).toBe("482 913");
    expect(groupCode("482913275")).toBe("482 913 275");
    expect(groupCode("AB12")).toBe("AB12");
  });

  test("formats a date in the given time zone", () => {
    expect(formatDateTime(new Date("2026-12-19T09:42:00Z"), "fr", "Africa/Porto-Novo")).toContain(
      "10:42",
    );
  });
});

describe("contents", () => {
  test("verification code in French", () => {
    const content = verificationCode({ code: "482913" }, fr);
    expect(content.title).toBe("Votre code de vérification");
    expect(content.expiry).toBe("Ce code expire dans 10 minutes.");
    expect(content.codeGrouped).toBe("482 913");
    expect(content.meta).toBeUndefined();
    expect(content.intro).toContain("Nuvia");
  });

  test("magic link without request details has no rows", () => {
    const content = magicLink({ url: "https://nuvia.example/login?t=1" }, fr);
    expect(content.rows).toBeUndefined();
    expect(content.button).toEqual({
      label: "Se connecter",
      url: "https://nuvia.example/login?t=1",
    });
    expect(content.fallback).toBeString();
  });

  test("magic link with a device lists it", () => {
    const content = magicLink({ url: "https://x.example", device: "Chrome, Windows" }, fr);
    expect(content.rows).toEqual([{ label: "Appareil", value: "Chrome, Windows" }]);
  });

  test("invitation initials come from the team name", () => {
    const content = invitation(
      { url: "https://x.example", inviterName: "Awa Mensah", teamName: "Atelier Lumière" },
      fr,
    );
    expect(content.team?.initials).toBe("AL");
    expect(content.title).toBe("Awa Mensah vous invite dans Atelier Lumière");
  });

  test("welcome has three default steps", () => {
    expect(welcome({ url: "https://x.example" }, en).steps).toHaveLength(3);
  });

  test("copy replaces any text", () => {
    expect(resetPassword({ url: "https://x.example", copy: { title: "Nouveau" } }, fr).title).toBe(
      "Nouveau",
    );
  });

  test("custom content keeps what it is given", () => {
    const content = custom(
      { title: "Facture disponible", intro: "Votre facture de décembre." },
      fr,
    );
    expect(content.title).toBe("Facture disponible");
    expect(content.preview).toBe("Facture disponible");
    expect(content.reason).toContain("Nuvia");
  });

  test("one minute is singular", () => {
    expect(verificationCode({ code: "1", expiresInMinutes: 1 }, en).expiry).toBe(
      "This code expires in 1 minute.",
    );
  });

  test("every example builds in both languages", () => {
    expect(Object.keys(examples.fr)).toEqual([
      "verification-code",
      "magic-link",
      "reset-password",
      "invitation",
      "welcome",
      "custom",
    ]);
    expect(examples.fr.invitation.role).toBe("Éditrice");
  });
});
