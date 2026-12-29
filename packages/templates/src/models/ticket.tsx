import type { ReactElement } from "react";
import { Button, Column, Container, Heading, Row, Section, Text } from "react-email";
import { STRINGS } from "../content.ts";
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

/** ticket: an accent band, a tinted panel and a monospaced stub under a dashed tear line. */
export function Ticket({ theme, content: ct, locale }: ModelProps): ReactElement {
  const c = palette(theme, "light");
  // Not `margin: 0`: React Email writes each side anyway, the shorthand would only repeat them.
  const flat = { marginTop: 0, marginBottom: 0 };
  const r = theme.radius;
  const mono = { ...flat, fontFamily: MONO, fontSize: 12, lineHeight: "18px" };
  const small = { ...flat, fontSize: 13, lineHeight: "20px" };
  const receipt = ct.rows?.length ? ct.rows : (ct.meta ?? []);
  const stub = receipt.length > 0 || Boolean(ct.note);
  return (
    <Shell
      theme={theme}
      content={ct}
      locale={locale}
      background={c.surface}
      backgroundClass="sk-canvas"
    >
      <Container style={{ maxWidth: 520, padding: "40px 16px" }}>
        <Section
          className="sk-card sk-line"
          style={{
            border: `1px solid ${c.line}`,
            borderRadius: Math.max(4, Math.round(r * 1.5)),
            backgroundColor: c.card,
            overflow: "hidden",
          }}
        >
          <Section
            className="sk-accent"
            style={{ height: 6, lineHeight: "6px", fontSize: 1, backgroundColor: c.accent }}
          >
            &nbsp;
          </Section>
          <Section style={{ padding: "32px 36px 28px" }}>
            <Row>
              <Column style={{ verticalAlign: "middle" }}>
                <Logo theme={theme} color={c.heading} />
              </Column>
              <Column style={{ verticalAlign: "middle", textAlign: "right" }}>
                {ct.label ? (
                  <Text className="sk-muted" style={{ ...mono, color: c.muted }}>
                    {ct.label}
                  </Text>
                ) : null}
              </Column>
            </Row>
            <Heading
              as="h1"
              className="sk-heading"
              style={{
                ...flat,
                marginTop: 28,
                fontFamily: theme.fontHeading,
                fontSize: 22,
                lineHeight: "30px",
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
            {ct.team || ct.steps?.length || ct.code || ct.button ? (
              <Section
                className="sk-panel"
                style={{
                  marginTop: 28,
                  padding: "28px 24px",
                  borderRadius: r,
                  backgroundColor: c.panel,
                  textAlign: "center",
                }}
              >
                {ct.team ? (
                  <Row align="center" style={{ width: "auto", marginBottom: 16 }}>
                    <Column style={{ width: 62, verticalAlign: "middle" }}>
                      <Text
                        className="sk-brand"
                        style={{
                          ...flat,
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
                    </Column>
                    <Column style={{ verticalAlign: "middle", textAlign: "left" }}>
                      <Text
                        className="sk-heading"
                        style={{ ...flat, fontSize: 15, fontWeight: 600, color: c.heading }}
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
                  <Section style={{ textAlign: "left", marginBottom: 16 }}>
                    {ct.steps.map((s) => (
                      <Row key={s.n} style={{ marginBottom: 12 }}>
                        <Column style={{ width: 40, verticalAlign: "top" }}>
                          <Text
                            className="sk-brand-ink"
                            style={{ ...mono, fontSize: 13, lineHeight: "24px", color: c.brandInk }}
                          >
                            {s.n.padStart(2, "0")}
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
                  <Section style={{ marginBottom: ct.button ? 16 : 0 }}>
                    <Text className="sk-muted" style={{ ...mono, color: c.muted }}>
                      {STRINGS[locale].yourCode}
                    </Text>
                    <Text
                      className="sk-heading"
                      style={{
                        marginTop: 8,
                        marginBottom: 8,
                        fontFamily: MONO,
                        fontSize: 44,
                        lineHeight: "52px",
                        fontWeight: 600,
                        letterSpacing: 2,
                        fontVariantNumeric: "tabular-nums",
                        color: c.heading,
                      }}
                    >
                      {ct.codeGrouped ?? ct.code}
                    </Text>
                    {ct.expiry ? (
                      <Text className="sk-muted" style={{ ...small, color: c.muted }}>
                        {ct.expiry}
                      </Text>
                    ) : null}
                  </Section>
                ) : null}
                {ct.button ? (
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
                ) : null}
              </Section>
            ) : null}
            {ct.button && ct.fallback ? (
              <Section style={{ paddingTop: 16 }}>
                <Fallback
                  url={ct.button.url}
                  label={ct.fallback}
                  muted={c.muted}
                  ink={c.brandInk}
                />
              </Section>
            ) : null}
          </Section>
          {stub ? (
            <>
              {/* The ticket's tear line; the side notches of the design need absolute positioning. */}
              <Section style={{ padding: "0 20px" }}>
                <div
                  className="sk-line"
                  style={{ height: 0, borderTop: `2px dashed ${c.line}`, fontSize: 0 }}
                />
              </Section>
              <Section style={{ padding: "20px 36px 28px" }}>
                {receipt.map((row) => (
                  <Row key={row.label} style={{ marginBottom: 8 }}>
                    <Column style={{ verticalAlign: "top" }}>
                      <Text className="sk-muted" style={{ ...mono, color: c.muted }}>
                        {row.label}
                      </Text>
                    </Column>
                    <Column
                      style={{ verticalAlign: "top", textAlign: "right", wordBreak: "break-word" }}
                    >
                      <Text className="sk-heading" style={{ ...mono, color: c.heading }}>
                        {row.value}
                      </Text>
                    </Column>
                  </Row>
                ))}
                {ct.note ? (
                  <Text
                    className="sk-muted"
                    style={{ ...small, marginTop: receipt.length ? 16 : 0, color: c.muted }}
                  >
                    {ct.note}
                  </Text>
                ) : null}
              </Section>
            </>
          ) : null}
        </Section>
        <Section style={{ paddingTop: 20, textAlign: "center" }}>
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
