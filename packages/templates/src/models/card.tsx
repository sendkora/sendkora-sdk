import type { CSSProperties, ReactElement } from "react";
import { Button, Column, Container, Heading, Row, Section, Text } from "react-email";
import {
  codeStyle,
  Fallback,
  footerLine,
  Logo,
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
  const small = { ...flat, fontSize: 13, lineHeight: "20px" };
  return (
    <Shell
      theme={theme}
      content={ct}
      locale={locale}
      background={c.canvas}
      backgroundClass="sk-canvas"
    >
      <Container tdClassName="sk-page" style={{ maxWidth: 520, padding: "40px 16px" }}>
        <Row>
          <Column align="center" style={{ paddingBottom: 24, lineHeight: "28px" }}>
            <Logo theme={theme} height={28} color={c.heading} center />
          </Column>
        </Row>
        <Section
          className="sk-card sk-line"
          tdClassName="sk-box"
          style={{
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
            <Row>
              <Column align="center" style={{ paddingTop: 24 }}>
                <Row align="center" width={48}>
                  <Column
                    align="center"
                    className="sk-brand"
                    style={{
                      height: 48,
                      borderRadius: r,
                      backgroundColor: c.brand,
                      color: c.brandFg,
                      fontSize: 16,
                      fontWeight: 600,
                    }}
                  >
                    {ct.team.initials}
                  </Column>
                </Row>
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
              </Column>
            </Row>
          ) : null}
          {ct.steps?.length ? (
            <Section style={{ paddingTop: 24, textAlign: "left" }}>
              {ct.steps.map((s) => (
                <Row key={s.n}>
                  <Column style={{ width: 38, paddingBottom: 14, verticalAlign: "top" }}>
                    <Text
                      className="sk-brand-ink sk-line"
                      style={
                        {
                          ...small,
                          width: 24,
                          height: 24,
                          lineHeight: "24px",
                          border: `1px solid ${c.line}`,
                          borderRadius: 13,
                          textAlign: "center",
                          fontWeight: 600,
                          color: c.brandInk,
                          // Outlook for Windows would draw two lines instead of a circle.
                          msoBorderAlt: "none",
                        } as CSSProperties
                      }
                    >
                      {s.n}
                    </Text>
                  </Column>
                  <Column style={{ paddingBottom: 14, verticalAlign: "top" }}>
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
            <Text
              className="sk-heading"
              style={{
                ...flat,
                ...codeStyle(ct.code, { size: 36, spacing: 8, room: 222 }),
                marginTop: 24,
                color: c.heading,
              }}
            >
              {ct.code}
            </Text>
          ) : null}
          {ct.code && ct.expiry ? (
            <Text
              className="sk-muted"
              style={{ ...flat, marginTop: 6, fontSize: 14, lineHeight: "20px", color: c.muted }}
            >
              {ct.expiry}
            </Text>
          ) : null}
          {ct.button ? (
            <Text style={{ ...flat, marginTop: 24 }}>
              <Button
                href={ct.button.url}
                className="sk-brand sk-button"
                style={{
                  padding: "12px 22px",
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
            </Text>
          ) : null}
          {ct.button && ct.fallback ? (
            <Fallback
              url={ct.button.url}
              label={ct.fallback}
              muted={c.muted}
              ink={c.brandInk}
              align="center"
            />
          ) : null}
          {ct.rows?.length ? (
            <Section style={{ paddingTop: 24 }}>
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
            <Text className="sk-muted" style={{ ...small, marginTop: 24, color: c.muted }}>
              {ct.note}
            </Text>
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
