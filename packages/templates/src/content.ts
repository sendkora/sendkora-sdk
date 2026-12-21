import { formatDateTime, groupCode, initials, type Locale } from "./format.ts";
import { en, type Strings } from "./locales/en.ts";
import { fr } from "./locales/fr.ts";
import type { Theme } from "./theme.ts";

export type { Locale } from "./format.ts";

export interface EmailRow {
  label: string;
  value: string;
}

/** What a model shows, whatever the use case: models only lay this out. */
export interface EmailContent {
  preview: string;
  label: string;
  title: string;
  intro: string;
  code?: string;
  codeGrouped?: string;
  expiry?: string;
  button?: { label: string; url: string };
  fallback?: string;
  rowsTitle?: string;
  rows?: EmailRow[];
  team?: { initials: string; name: string; detail?: string };
  steps?: { n: string; title: string; text: string }[];
  meta?: EmailRow[];
  note?: string;
  reason: string;
  /** The footer's unsubscribe link (marketing emails). */
  unsubscribe?: { label: string; url: string };
}

export interface ContentContext {
  theme: Theme;
  locale: Locale;
  timeZone: string;
}

export type ContentId =
  "verification-code" | "magic-link" | "reset-password" | "invitation" | "welcome" | "custom";

/** Every content accepts `copy` to replace any of its texts. */
interface Copyable {
  copy?: Partial<EmailContent>;
}

export interface VerificationCodeProps extends Copyable {
  code: string;
  expiresInMinutes?: number;
  requestedAt?: Date;
  email?: string;
}
export interface MagicLinkProps extends Copyable {
  url: string;
  expiresInMinutes?: number;
  requestedAt?: Date;
  device?: string;
  location?: string;
}
export interface ResetPasswordProps extends Copyable {
  url: string;
  expiresInMinutes?: number;
  requestedAt?: Date;
  device?: string;
}
export interface InvitationProps extends Copyable {
  url: string;
  inviterName: string;
  teamName: string;
  role?: string;
  memberCount?: number;
  expiresInDays?: number;
  email?: string;
}
export interface WelcomeProps extends Copyable {
  url: string;
  userName?: string;
  steps?: { title: string; text: string }[];
}
export type CustomProps = Copyable &
  Omit<EmailContent, "reason" | "preview" | "label" | "intro"> & {
    intro?: string;
    reason?: string;
    preview?: string;
    label?: string;
  };

/** Every text of the emails, by language. */
export const STRINGS: Record<Locale, Strings> = { en, fr };

// Optional details become rows only when given: an email never shows an empty line.
function rows(items: [string, string | undefined][]): EmailRow[] | undefined {
  const kept = items.filter((item): item is [string, string] => Boolean(item[1]?.trim()));
  return kept.length ? kept.map(([label, value]) => ({ label, value })) : undefined;
}

function finish(content: EmailContent, copy: Partial<EmailContent> | undefined): EmailContent {
  const merged = { ...content, ...copy };
  for (const key of Object.keys(merged) as (keyof EmailContent)[])
    if (merged[key] === undefined) delete merged[key];
  return merged;
}

export function verificationCode(p: VerificationCodeProps, c: ContentContext): EmailContent {
  const t = STRINGS[c.locale];
  const s = t.verificationCode;
  const app = c.theme.name;
  return finish(
    {
      preview: s.preview(app, p.code),
      label: s.label,
      title: s.title,
      intro: s.intro(app),
      code: p.code,
      codeGrouped: groupCode(p.code),
      expiry: s.expiry(p.expiresInMinutes ?? 10),
      meta: rows([
        [t.requestedAt, p.requestedAt && formatDateTime(p.requestedAt, c.locale, c.timeZone)],
        [t.address, p.email],
      ]),
      note: s.note,
      reason: s.reason,
    },
    p.copy,
  );
}

export function magicLink(p: MagicLinkProps, c: ContentContext): EmailContent {
  const t = STRINGS[c.locale];
  const s = t.magicLink;
  const app = c.theme.name;
  const details = rows([
    [t.device, p.device],
    [t.location, p.location],
    [t.time, p.requestedAt && formatDateTime(p.requestedAt, c.locale, c.timeZone)],
  ]);
  return finish(
    {
      preview: s.preview(app),
      label: s.label,
      title: s.title(app),
      intro: s.intro(p.expiresInMinutes ?? 15),
      button: { label: s.button, url: p.url },
      fallback: t.fallback,
      rowsTitle: details && s.rowsTitle,
      rows: details,
      note: s.note,
      reason: s.reason,
    },
    p.copy,
  );
}

export function resetPassword(p: ResetPasswordProps, c: ContentContext): EmailContent {
  const t = STRINGS[c.locale];
  const s = t.resetPassword;
  const app = c.theme.name;
  return finish(
    {
      preview: s.preview(app),
      label: s.label,
      title: s.title,
      intro: s.intro(app, p.expiresInMinutes ?? 60),
      button: { label: s.button, url: p.url },
      fallback: t.fallback,
      meta: rows([
        [t.requestedAt, p.requestedAt && formatDateTime(p.requestedAt, c.locale, c.timeZone)],
        [t.device, p.device],
      ]),
      note: s.note,
      reason: s.reason,
    },
    p.copy,
  );
}

export function invitation(p: InvitationProps, c: ContentContext): EmailContent {
  const t = STRINGS[c.locale];
  const s = t.invitation;
  const detail = s.detail(p.memberCount, p.role);
  return finish(
    {
      preview: s.preview(p.inviterName, p.teamName),
      label: s.label,
      title: s.title(p.inviterName, p.teamName),
      intro: s.intro(c.theme.name, p.expiresInDays ?? 7),
      team: { initials: initials(p.teamName), name: p.teamName, ...(detail ? { detail } : {}) },
      button: { label: s.button, url: p.url },
      fallback: t.fallback,
      meta: rows([[s.sentBy, p.inviterName]]),
      note: s.note,
      reason: s.reason(p.email, p.teamName),
    },
    p.copy,
  );
}

export function welcome(p: WelcomeProps, c: ContentContext): EmailContent {
  const s = STRINGS[c.locale].welcome;
  const app = c.theme.name;
  return finish(
    {
      preview: s.preview(app),
      label: s.label,
      title: s.title(app, p.userName),
      intro: s.intro,
      steps: (p.steps ?? s.steps).map((step, i) => ({ n: String(i + 1), ...step })),
      button: { label: s.button(app), url: p.url },
      fallback: STRINGS[c.locale].fallback,
      note: s.note,
      reason: s.reason(app),
    },
    p.copy,
  );
}

export function custom(p: CustomProps, c: ContentContext): EmailContent {
  const { copy, ...given } = p;
  return finish(
    {
      ...given,
      preview: p.preview ?? p.title,
      label: p.label ?? "",
      intro: p.intro ?? "",
      codeGrouped: p.codeGrouped ?? (p.code ? groupCode(p.code) : undefined),
      fallback: p.fallback ?? (p.button ? STRINGS[c.locale].fallback : undefined),
      reason: p.reason ?? STRINGS[c.locale].custom.reason(c.theme.name),
    },
    copy,
  );
}

export const contents = {
  "verification-code": verificationCode,
  "magic-link": magicLink,
  "reset-password": resetPassword,
  invitation,
  welcome,
  custom,
} as const;

const at = new Date("2026-12-19T09:42:00Z");

type Examples = {
  "verification-code": VerificationCodeProps;
  "magic-link": MagicLinkProps;
  "reset-password": ResetPasswordProps;
  invitation: InvitationProps;
  welcome: WelcomeProps;
  custom: CustomProps;
};

const sample = (role: string, location: string, custom: CustomProps): Examples => ({
  "verification-code": { code: "482913", requestedAt: at, email: "camille@example.com" },
  "magic-link": {
    url: "https://app.example.com/login?token=7f3a9c2e",
    device: "Chrome, Windows",
    location,
    requestedAt: at,
  },
  "reset-password": {
    url: "https://app.example.com/reset?token=c41d8e07",
    requestedAt: at,
    device: "Chrome, Windows",
  },
  invitation: {
    url: "https://app.example.com/invite?token=5b02fa61",
    inviterName: "Awa Mensah",
    teamName: "Atelier Lumière",
    role,
    memberCount: 4,
    email: "camille@example.com",
  },
  welcome: { url: "https://app.example.com", userName: "Camille" },
  custom,
});

/** Sample data for the gallery, `sendkora preview` and tests, per language. */
export const examples: Record<Locale, Examples> = {
  en: sample("Editor", "Cotonou, Benin", {
    title: "Your December invoice is ready",
    intro: "Thank you for your payment.",
    rowsTitle: "Invoice",
    rows: [
      { label: "Plan", value: "Pro, monthly" },
      { label: "Amount", value: "25,000 FCFA" },
    ],
    button: { label: "Download the invoice", url: "https://app.example.com/invoices/2026-12" },
  }),
  fr: sample("Éditrice", "Cotonou, Bénin", {
    title: "Votre facture de décembre est prête",
    intro: "Merci pour votre paiement.",
    rowsTitle: "Facture",
    rows: [
      { label: "Formule", value: "Pro, mensuelle" },
      { label: "Montant", value: "25 000 FCFA" },
    ],
    button: { label: "Télécharger la facture", url: "https://app.example.com/factures/2026-12" },
  }),
};
