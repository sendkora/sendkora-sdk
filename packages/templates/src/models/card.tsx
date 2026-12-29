import type { ReactElement } from "react";
import { Button, Column, Container, Heading, Row, Section, Text } from "react-email";
import {
  Fallback,
  footerLine,
  Logo,
  MONO,
  type ModelProps,
  Shell,
  Unsubscribe,
} from "../shell.tsx";
import { palette } from "../theme.ts";

/** card: a bordered, centred card on the brand's tint. */
export function Card({ theme, content: ct, locale }: ModelProps): ReactElement {
  const c = palette(theme, "light");
  // Not `margin: 0`: React Email writes each side anyway, the shorthand would only repeat them.
  const flat = { marginTop: 0, marginBottom: 0 };
  const r = theme.radius;
  const gap = { paddingTop: 24 };
  const small = { ...flat, fontSize: 13, lineHeight: "20px" };
  return (
    <Shell
      theme={theme}
      content={ct}
      locale={locale}
      background={c.canvas}
      backgroundClass="sk-canvas"
    >
      <Container style={{ maxWidth: 520, padding: "40px 16px" }}>
        <Section style={{ textAlign: "center" }}>
          <Logo theme={theme} height={28} color={c.heading} center />
        </Section>
        <Section
          className="sk-card sk-line"
          style={{
            marginTop: 24,
            padding: "40px 32px 36px",
            border: `1px solid ${c.line}`,
            borderRadius: Math.max(4, Math.round(r * 1.5)),
            backgroundColor: c.card,
            textAlign: "center",
          }}
        >
          <Heading
            as="h1"
            className="sk-heading"
            style={{
              ...flat,
              fontFamily: theme.fontHeading,
              fontSize: 24,
              lineHeight: "32px",
              fontWeight: 600,
              color: c.heading,
            }}
          >
            {ct.title}
          </Heading>
          {ct.intro ? (
            <Text
              className="sk-text"
              style={{ ...flat, marginTop: 8, fontSize: 15, color: c.text }}
            >
              {ct.intro}
            </Text>
          ) : null}
          {ct.team ? (
            <Section style={gap}>
              <Text
                className="sk-brand"
                style={{
                  ...flat,
                  marginLeft: "auto",
                  marginRight: "auto",
                  width: 48,
                  height: 48,
                  lineHeight: "48px",
                  borderRadius: r,
                  backgroundColor: c.brand,
                  color: c.brandFg,
                  fontSize: 16,
                  fontWeight: 600,
                  textAlign: "center",
                }}
              >
                {ct.team.initials}
              </Text>
              <Text
                className="sk-heading"
                style={{ ...flat, marginTop: 8, fontSize: 15, fontWeight: 600, color: c.heading }}
              >
                {ct.team.name}
              </Text>
              {ct.team.detail ? (
                <Text className="sk-muted" style={{ ...small, color: c.muted }}>
                  {ct.team.detail}
                </Text>
              ) : null}
            </Section>
          ) : null}
          {ct.steps?.length ? (
            <Section style={{ ...gap, textAlign: "left" }}>
              {ct.steps.map((s) => (
                <Row key={s.n} style={{ marginBottom: 14 }}>
                  <Column style={{ width: 38, verticalAlign: "top" }}>
                    <Text
                      className="sk-brand-ink sk-line"
                      style={{
                        ...small,
                        width: 24,
                        height: 24,
                        lineHeight: "24px",
                        border: `1px solid ${c.line}`,
                        borderRadius: 13,
                        textAlign: "center",
                        fontWeight: 600,
                        color: c.brandInk,
                      }}
                    >
                      {s.n}
                    </Text>
                  </Column>
                  <Column style={{ verticalAlign: "top" }}>
                    <Text
                      className="sk-heading"
                      style={{ ...flat, fontSize: 15, fontWeight: 600, color: c.heading }}
                    >
                      {s.title}
                    </Text>
                    <Text
                      className="sk-muted"
                      style={{ ...flat, fontSize: 14, lineHeight: "20px", color: c.muted }}
                    >
                      {s.text}
                    </Text>
                  </Column>
                </Row>
              ))}
            </Section>
          ) : null}
          {ct.code ? (
            <Section style={gap}>
              <Text
                className="sk-heading"
                style={{
                  ...flat,
                  fontFamily: MONO,
                  fontSize: 36,
                  lineHeight: "44px",
                  fontWeight: 600,
                  letterSpacing: 8,
                  fontVariantNumeric: "tabular-nums",
                  color: c.heading,
                }}
              >
                {ct.code}
              </Text>
              {ct.expiry ? (
                <Text
                  className="sk-muted"
                  style={{
                    ...flat,
                    marginTop: 6,
                    fontSize: 14,
                    lineHeight: "20px",
                    color: c.muted,
                  }}
                >
                  {ct.expiry}
                </Text>
              ) : null}
            </Section>
          ) : null}
          {ct.button ? (
            <Section style={gap}>
              <Button
                href={ct.button.url}
                className="sk-brand"
                style={{
                  padding: "12px 28px",
                  borderRadius: r,
                  backgroundColor: c.brand,
                  color: c.brandFg,
                  fontSize: 15,
                  lineHeight: "24px",
                  fontWeight: 600,
                  textDecoration: "none",
                }}
              >
                {ct.button.label}
              </Button>
              {ct.fallback ? (
                <Fallback
                  url={ct.button.url}
                  label={ct.fallback}
                  muted={c.muted}
                  ink={c.brandInk}
                  align="center"
                />
              ) : null}
            </Section>
          ) : null}
          {ct.rows?.length ? (
            <Section style={gap}>
              <Section
                className="sk-panel"
                style={{
                  padding: "16px 20px",
                  borderRadius: r,
                  backgroundColor: c.surface,
                  textAlign: "left",
                }}
              >
                {ct.rowsTitle ? (
                  <Text
                    className="sk-heading"
                    style={{ ...small, marginBottom: 8, fontWeight: 600, color: c.heading }}
                  >
                    {ct.rowsTitle}
                  </Text>
                ) : null}
                {ct.rows.map((row) => (
                  <Row key={row.label}>
                    <Column style={{ width: 88, verticalAlign: "top" }}>
                      <Text className="sk-muted" style={{ ...small, color: c.muted }}>
                        {row.label}
                      </Text>
                    </Column>
                    <Column style={{ verticalAlign: "top", wordBreak: "break-word" }}>
                      <Text className="sk-heading" style={{ ...small, color: c.heading }}>
                        {row.value}
                      </Text>
                    </Column>
                  </Row>
                ))}
              </Section>
            </Section>
          ) : null}
          {ct.note ? (
            <Section style={gap}>
              <Text className="sk-muted" style={{ ...small, color: c.muted }}>
                {ct.note}
              </Text>
            </Section>
          ) : null}
        </Section>
        <Section style={{ paddingTop: 24, textAlign: "center" }}>
          <Text
            className="sk-muted"
            style={{ ...flat, fontSize: 12, lineHeight: "18px", color: c.muted }}
          >
            {footerLine(theme)}
          </Text>
          <Text
            className="sk-muted"
            style={{ ...flat, marginTop: 4, fontSize: 12, lineHeight: "18px", color: c.muted }}
          >
            {ct.reason}
          </Text>
          <Unsubscribe content={ct} color={c.muted} />
        </Section>
      </Container>
    </Shell>
  );
}
