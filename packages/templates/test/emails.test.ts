import { describe, expect, test } from "bun:test";
import { createSendkora } from "@sendkora/core";
import { createElement } from "react";
import { render } from "react-email";
import { catalog, createEmails, type SendkoraConfig } from "../src/emails.tsx";
import type { Model } from "../src/shell.tsx";

const theme = { name: "Nuvia", brand: "#1D4ED8" };
const Mine: Model = ({ content }) => createElement("p", null, `mine: ${content.title}`);

describe("createEmails", () => {
  test("renders with the app's theme, never the Sendkora brand", async () => {
    const emails = createEmails({ template: "card", theme, locale: "fr" });
    const html = await render(emails.verificationCode({ code: "482913" }));
    expect(html).toContain("Nuvia");
    expect(html).not.toContain("Sendkora");
  });

  test("an unknown template names the five models", () => {
    expect(() => createEmails({ template: "inconnu", theme } as unknown as SendkoraConfig)).toThrow(
      'Unknown template "inconnu". Use one of: letter, card, ticket, console, editorial.',
    );
  });

  test("a missing theme is refused", () => {
    expect(() => createEmails({ template: "card" } as unknown as SendkoraConfig)).toThrow(
      "Pass a `theme` (at least name and brand): emails never fall back to the Sendkora brand.",
    );
  });

  test("an app's own model is used", async () => {
    const emails = createEmails({ template: Mine, theme });
    expect(await render(emails.custom({ title: "Hello" }))).toContain("mine: Hello");
  });

  test("a per-call template wins over the configuration", async () => {
    const emails = createEmails({ template: "card", theme, locale: "fr" });
    const html = await render(emails.verificationCode({ code: "482913" }, { template: "ticket" }));
    expect(html).toContain("Votre code");
  });

  test("a per-call locale wins over the configuration", async () => {
    const emails = createEmails({ template: "letter", theme, locale: "fr" });
    const html = await render(emails.magicLink({ url: "https://a.example" }, { locale: "en" }));
    expect(html).toContain("Sign in to Nuvia");
  });

  test("sends through @sendkora/core with html and text filled", async () => {
    const mail = createSendkora({ mode: "test" });
    const emails = createEmails({ template: "letter", theme });
    const { error } = await mail.send({
      from: "Nuvia <hello@nuvia.example>",
      to: "awa@example.com",
      subject: "Welcome",
      react: emails.welcome({ url: "https://nuvia.example" }),
    });
    expect(error).toBeNull();
    expect(mail.outbox[0]?.html).toContain("https://nuvia.example");
    expect(mail.outbox[0]?.text).toContain("https://nuvia.example");
  });
});

describe("catalog", () => {
  test("lists the five models in order", () => {
    expect(catalog.models.map((m) => m.id)).toEqual([
      "letter",
      "card",
      "ticket",
      "console",
      "editorial",
    ]);
  });

  test("lists every content with its required props", () => {
    expect(catalog.contents.map((c) => c.id)).toEqual([
      "verification-code",
      "magic-link",
      "reset-password",
      "invitation",
      "welcome",
      "custom",
    ]);
    expect(catalog.contents.find((c) => c.id === "invitation")?.required).toEqual([
      "url",
      "inviterName",
      "teamName",
    ]);
  });
});

describe("unsubscribe link", () => {
  const emails = createEmails({
    template: "letter",
    theme: { name: "Acme", brand: "#0F766E" },
    locale: "fr",
  });
  const url = "https://acme.test/unsubscribe?token=abc";

  test("every model shows it in the footer when asked, none without", async () => {
    for (const template of catalog.models.map((model) => model.id)) {
      const html = await render(
        emails.custom({ title: "News" }, { template, unsubscribeUrl: url }),
      );
      expect(html).toContain(`href="${url.replace("&", "&amp;")}"`);
      expect(html).toContain("Se désinscrire");
      expect(await render(emails.custom({ title: "News" }, { template }))).not.toContain(
        "Se désinscrire",
      );
    }
  });
});
