import { createElement, type ReactElement } from "react";
import {
  type ContentContext,
  type CustomProps,
  custom,
  type EmailContent,
  type InvitationProps,
  invitation,
  type Locale,
  type MagicLinkProps,
  magicLink,
  type ResetPasswordProps,
  resetPassword,
  STRINGS,
  type VerificationCodeProps,
  verificationCode,
  type WelcomeProps,
  welcome,
} from "./content.ts";
import { Card } from "./models/card.tsx";
import { Console } from "./models/console.tsx";
import { Editorial } from "./models/editorial.tsx";
import { Letter } from "./models/letter.tsx";
import { Ticket } from "./models/ticket.tsx";
import type { Model } from "./shell.tsx";
import { defineTheme, type ThemeInput } from "./theme.ts";

export type ModelId = "letter" | "card" | "ticket" | "console" | "editorial";

export const models: Record<ModelId, Model> = {
  letter: Letter,
  card: Card,
  ticket: Ticket,
  console: Console,
  editorial: Editorial,
};

export interface SendkoraConfig {
  /** A model id, or your own model (for example one copied with `sendkora add`). */
  template: ModelId | Model;
  theme: ThemeInput;
  /** Default "en". */
  locale?: Locale;
  /** Time zone for dates in emails, default "UTC". */
  timeZone?: string;
  /** Where `sendkora add` copies models, default "emails". */
  emailsDir?: string;
}

/** Typed helper for sendkora.config.ts. */
export const defineConfig = (config: SendkoraConfig): SendkoraConfig => config;

export interface EmailOptions {
  template?: ModelId | Model;
  locale?: Locale;
  /** Adds an unsubscribe link to the footer: `mail.preferences.url(...)` for marketing emails. */
  unsubscribeUrl?: string;
}

function resolve(template: ModelId | Model): Model {
  if (typeof template === "function") return template;
  const model = models[template as ModelId];
  if (!model) {
    const ids = Object.keys(models).join(", ");
    throw new Error(`Unknown template "${String(template)}". Use one of: ${ids}.`);
  }
  return model;
}

/** One function per content; each returns a React element ready for `send({ react })`. */
export function createEmails(config: SendkoraConfig) {
  if (!config.theme)
    throw new Error(
      "Pass a `theme` (at least name and brand): emails never fall back to the Sendkora brand.",
    );
  const theme = defineTheme(config.theme);
  const base = resolve(config.template);
  const make =
    <P,>(build: (props: P, context: ContentContext) => EmailContent) =>
    (props: P, options: EmailOptions = {}): ReactElement => {
      const locale = options.locale ?? config.locale ?? "en";
      const model = options.template ? resolve(options.template) : base;
      const built = build(props, { theme, locale, timeZone: config.timeZone ?? "UTC" });
      const content = options.unsubscribeUrl
        ? {
            ...built,
            unsubscribe: { label: STRINGS[locale].unsubscribe, url: options.unsubscribeUrl },
          }
        : built;
      return createElement(model, { theme, content, locale });
    };
  return {
    verificationCode: make<VerificationCodeProps>(verificationCode),
    magicLink: make<MagicLinkProps>(magicLink),
    resetPassword: make<ResetPasswordProps>(resetPassword),
    invitation: make<InvitationProps>(invitation),
    welcome: make<WelcomeProps>(welcome),
    custom: make<CustomProps>(custom),
  };
}

/** What the CLI, the gallery and agents read: models with their names, contents with their props. */
export const catalog = {
  models: [
    {
      id: "letter",
      name: { en: "Letter", fr: "Lettre" },
      description: {
        en: "A left-aligned letter, no card and no background. The plainest, and the sturdiest when a mail client inverts colours.",
        fr: "Une lettre alignée à gauche, sans carte ni fond. Le plus sobre, et le plus solide quand une messagerie inverse les couleurs.",
      },
    },
    {
      id: "card",
      name: { en: "Card", fr: "Carte" },
      description: {
        en: "A bordered card on a background tinted with your colour. Only the button carries the full colour.",
        fr: "Une carte bordée sur un fond teinté de votre couleur. Seul le bouton porte la couleur pleine.",
      },
    },
    {
      id: "ticket",
      name: { en: "Ticket", fr: "Ticket" },
      description: {
        en: "The code or the action in the middle of a large panel, followed by a receipt-style summary.",
        fr: "Le code ou l'action au centre, dans un grand panneau, suivi d'un récapitulatif façon reçu.",
      },
    },
    {
      id: "console",
      name: { en: "Console", fr: "Console" },
      description: {
        en: "Dark first, with monospaced labels. For developer tools.",
        fr: "Sombre d'abord, avec des libellés à chasse fixe. Pour les outils de développeurs.",
      },
    },
    {
      id: "editorial",
      name: { en: "Editorial", fr: "Éditorial" },
      description: {
        en: "A large title and a rule of colour down the side. For brands that like to write.",
        fr: "Un grand titre et un filet de couleur sur le côté. Pour les marques qui aiment écrire.",
      },
    },
  ] satisfies { id: ModelId; name: Record<Locale, string>; description: Record<Locale, string> }[],
  contents: [
    {
      id: "verification-code",
      required: ["code"],
      optional: ["expiresInMinutes", "requestedAt", "email", "copy"],
    },
    {
      id: "magic-link",
      required: ["url"],
      optional: ["expiresInMinutes", "requestedAt", "device", "location", "copy"],
    },
    {
      id: "reset-password",
      required: ["url"],
      optional: ["expiresInMinutes", "requestedAt", "device", "copy"],
    },
    {
      id: "invitation",
      required: ["url", "inviterName", "teamName"],
      optional: ["role", "memberCount", "expiresInDays", "email", "copy"],
    },
    { id: "welcome", required: ["url"], optional: ["userName", "steps", "copy"] },
    {
      id: "custom",
      required: ["title"],
      optional: ["intro", "code", "button", "rows", "steps", "note", "reason", "preview", "copy"],
    },
  ],
};
