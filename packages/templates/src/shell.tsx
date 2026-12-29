import type { CSSProperties, ReactElement, ReactNode } from "react";
import { Body, Column, Head, Html, Img, Link, Preview, Row, Section, Text } from "react-email";
import type { EmailContent, EmailRow, Locale } from "./content.ts";
import { type Palette, palette, type Theme } from "./theme.ts";

export interface ModelProps {
  theme: Theme;
  content: EmailContent;
  locale: Locale;
}

/** A layout: any React component that lays out an EmailContent with a Theme. */
export type Model = (props: ModelProps) => ReactElement;

// Not `margin: 0`: React Email writes each side anyway, the shorthand would only repeat them.
const flat = { marginTop: 0, marginBottom: 0 };

export const MONO = "ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace";

// Phones: less air around the text, what sits beside the logo goes under it, a button takes the
// whole width. The apps that ignore this rule still get an email that fits 320 px.
const PHONE_CSS = `@media (max-width:480px){${[
  ".sk-page{padding:24px 12px!important}",
  ".sk-sheet{padding:32px 20px!important}",
  ".sk-box{padding-left:20px!important;padding-right:20px!important}",
  ".sk-steps{padding:0!important}",
  ".sk-stub{padding-left:8px!important;padding-right:8px!important}",
  ".sk-stack{float:none!important;display:block!important;text-align:left!important}",
  ".sk-aside{padding:8px 0 0!important}",
  ".sk-button{display:block!important;padding-left:12px!important;padding-right:12px!important;text-align:center!important}",
].join("")}}`;

// Outlook for Windows gives a table inside another its own font, and cuts the bottom of the last
// line of a cell. Not on every <p>: one that holds a button would lose its top.
const outlookCss = (theme: Theme): string =>
  // Without its quotes, which React 18 would escape.
  `td{font-family:${theme.fontBody.replace(/["']/g, "")}}.sk-text,.sk-muted{mso-line-height-rule:exactly}`;

/**
 * The style of a code: on one line, always. It keeps `size` when it fits in `room`, the width it has
 * on a 320 px phone, and gets smaller otherwise.
 */
export function codeStyle(
  code: string,
  { size, spacing, room }: { size: number; spacing: number; room: number },
): CSSProperties {
  // The widest monospaced font of phones, SF Mono, takes 0.62 em per character.
  const fits = Math.floor(room / (code.length * (0.63 + spacing / size)));
  const fontSize = Math.min(size, fits);
  return {
    fontFamily: MONO,
    fontSize,
    lineHeight: `${fontSize + 8}px`,
    fontWeight: 600,
    letterSpacing: Math.floor((spacing * fontSize) / size),
    fontVariantNumeric: "tabular-nums",
    whiteSpace: "nowrap",
  };
}

/** "Device : Chrome" in French typography, "Device: Chrome" in English. */
export const rowText = (row: EmailRow, locale: Locale): string =>
  `${row.label}${locale === "fr" ? " : " : ": "}${row.value}`;

// Apple Mail, iOS Mail and Outlook for Mac honour this; Gmail keeps the light version.
function darkCss(theme: Theme): string {
  const d: Palette = palette(theme, "dark");
  const bg = (cls: string, c: string) => `.${cls}{background-color:${c}!important}`;
  const fg = (cls: string, c: string) => `.${cls}{color:${c}!important}`;
  return `@media (prefers-color-scheme: dark){${[
    bg("sk-paper", d.paper),
    bg("sk-canvas", d.canvas),
    bg("sk-card", d.card),
    bg("sk-panel", d.panel),
    bg("sk-surface", d.surface),
    bg("sk-rule", d.line),
    fg("sk-heading", d.heading),
    fg("sk-text", d.text),
    fg("sk-muted", d.muted),
    fg("sk-brand-ink", d.brandInk),
    `.sk-line{border-color:${d.line}!important}`,
    `.sk-brand{background-color:${d.brand}!important;color:${d.brandFg}!important}`,
    `.sk-brand-fill{background-color:${d.brand}!important}`,
    `.sk-accent{background-color:${d.accent}!important;border-color:${d.accent}!important}`,
    `.sk-accent-ink{color:${d.accent}!important}`,
    `.sk-accent-rule{border-color:${d.accent}!important}`,
    ".sk-logo-light{display:none!important}",
    ".sk-logo-dark{display:block!important;max-height:none!important;overflow:visible!important}",
  ].join("")}}`;
}

export interface ShellProps extends ModelProps {
  /** "dark-first" for layouts that are dark in every client (console). */
  scheme?: "light" | "dark-first";
  background: string;
  backgroundClass?: string;
  children: ReactNode;
}

/** html, head, dark-mode rules, inbox preview line and body shared by every model. */
export function Shell({
  theme,
  content,
  locale,
  scheme = "light",
  background,
  backgroundClass,
  children,
}: ShellProps): ReactElement {
  const schemes = scheme === "dark-first" ? "dark" : "light dark";
  const text = scheme === "dark-first" ? palette(theme, "dark").text : palette(theme, "light").text;
  return (
    <Html lang={locale} dir="ltr">
      <Head>
        <meta name="color-scheme" content={schemes} />
        <meta name="supported-color-schemes" content={schemes} />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        {/* Without it, iOS turns a code or a date into a blue link. */}
        <meta name="format-detection" content="telephone=no, date=no, address=no, email=no" />
        {theme.fontUrl ? <link rel="stylesheet" href={theme.fontUrl} /> : null}
        <style>{outlookCss(theme) + PHONE_CSS}</style>
        {scheme === "light" ? <style>{darkCss(theme)}</style> : null}
      </Head>
      <Preview>{content.preview}</Preview>
      <Body
        lang={locale}
        className={backgroundClass}
        style={{
          margin: 0,
          padding: 0,
          backgroundColor: background,
          color: text,
          fontFamily: theme.fontBody,
          fontSize: 15,
          lineHeight: "24px",
        }}
      >
        {/* Body copies its style onto an inner cell but not its class: this section carries both,
            so the dark-mode rule can repaint the background. */}
        <Section className={backgroundClass} style={{ backgroundColor: background }}>
          {children}
        </Section>
      </Body>
    </Html>
  );
}

export interface LogoProps {
  theme: Theme;
  height?: number;
  /** Text colour of the name next to the square mark. */
  color: string;
  /** Always use the dark-background logo (console). */
  onDark?: boolean;
  center?: boolean;
}

/** The app's logo, or a square with its initial and its name when it has none. */
export function Logo({
  theme,
  height = 24,
  color,
  onDark = false,
  center = false,
}: LogoProps): ReactElement {
  const logo = theme.logo;
  if (logo) {
    const width = Math.round((logo.width * height) / logo.height);
    const alt = logo.alt ?? theme.name;
    const image = (src: string, className?: string) => (
      <Img
        src={src}
        alt={alt}
        width={width}
        height={height}
        className={className}
        style={{
          display: "block",
          border: 0,
          ...(center ? { marginLeft: "auto", marginRight: "auto" } : {}),
        }}
      />
    );
    if (onDark) return image(logo.srcDark ?? logo.src);
    if (!logo.srcDark) return image(logo.src);
    return (
      <>
        {image(logo.src, "sk-logo-light")}
        {/* Hidden unless dark mode. The block, not the image: Outlook for Windows shows an image
            whatever its own style says. */}
        <div
          className="sk-logo-dark"
          style={
            { display: "none", maxHeight: 0, overflow: "hidden", msoHide: "all" } as CSSProperties
          }
        >
          {image(logo.srcDark)}
        </div>
      </>
    );
  }
  const p = palette(theme, onDark ? "dark" : "light");
  return (
    // As wide as its content: Row says width="100%", which Outlook for Windows obeys.
    <Row align={center ? "center" : undefined} width={undefined}>
      <Column
        align="center"
        className={onDark ? undefined : "sk-brand"}
        style={{
          width: height,
          height,
          lineHeight: 1.2,
          borderRadius: Math.min(theme.radius, 8),
          backgroundColor: p.brand,
          color: p.brandFg,
          fontSize: Math.round(height * 0.55),
          fontWeight: 700,
        }}
      >
        {theme.name.slice(0, 1).toUpperCase()}
      </Column>
      <Column style={{ paddingLeft: 10 }}>
        <Text
          className={onDark ? undefined : "sk-heading"}
          style={{
            ...flat,
            fontFamily: theme.fontHeading,
            fontSize: 15,
            lineHeight: "24px",
            fontWeight: 600,
            color,
          }}
        >
          {theme.name}
        </Text>
      </Column>
    </Row>
  );
}

export interface FallbackProps {
  url: string;
  label: string;
  muted: string;
  ink: string;
  dark?: boolean;
  /** The alignment around it when missing. */
  align?: "left" | "center";
}

/** The button's link written out, for clients that block buttons or images. */
export function Fallback({ url, label, muted, ink, dark, align }: FallbackProps): ReactElement {
  return (
    <Section style={{ paddingTop: 12, textAlign: align }}>
      <Text
        className={dark ? undefined : "sk-muted"}
        style={{ ...flat, fontSize: 13, lineHeight: "20px", color: muted }}
      >
        {label}
      </Text>
      <Link
        href={url}
        className={dark ? undefined : "sk-brand-ink"}
        style={{
          fontFamily: MONO,
          fontSize: 12,
          lineHeight: "18px",
          color: ink,
          wordBreak: "break-all",
        }}
      >
        {url}
      </Link>
    </Section>
  );
}

/** The footer's unsubscribe link, when the email has one. */
export function Unsubscribe({
  content,
  color,
  dark,
  mono,
}: {
  content: EmailContent;
  color: string;
  dark?: boolean;
  mono?: boolean;
}): ReactElement | null {
  if (!content.unsubscribe) return null;
  return (
    <Text
      className={dark ? undefined : "sk-muted"}
      style={{
        ...flat,
        marginTop: 4,
        fontSize: 12,
        lineHeight: "18px",
        color,
        ...(mono ? { fontFamily: MONO } : {}),
      }}
    >
      <Link
        href={content.unsubscribe.url}
        className={dark ? undefined : "sk-muted"}
        style={{ color, textDecoration: "underline" }}
      >
        {content.unsubscribe.label}
      </Link>
    </Text>
  );
}

/** "Sendkora · Aetrix Lab SARL", without the dot when there is no address. */
export const footerLine = (theme: Theme): string =>
  theme.address ? `${theme.name} · ${theme.address}` : theme.name;
