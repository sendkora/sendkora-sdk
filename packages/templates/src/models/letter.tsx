import type { ReactElement } from "react";
import { Button, Column, Container, Heading, Row, Section, Text } from "react-email";
import {
  codeStyle,
  Fallback,
  footerLine,
  Logo,
  MONO,
  type ModelProps,
  rowText,
  Shell,
  Unsubscribe,
} from "../shell.tsx";
import { palette } from "../theme.ts";

/** letter: a plain left-aligned letter, no card and no background. */
export function Letter({ theme, content: ct, locale }: ModelProps): ReactElement {
  const c = palette(theme, "light");
  // Not `margin: 0`: React Email writes each side anyway, the shorthand would only repeat them.
  const flat = { marginTop: 0, marginBottom: 0 };
  const r = theme.radius;
  const gap = { paddingTop: 32 };
  return (
    <Shell
      theme={theme}
      content={ct}
      locale={locale}
      background={c.paper}
      backgroundClass="sk-paper"
    >
      <Container tdClassName="sk-sheet" style={{ maxWidth: 520, padding: "48px 24px 40px" }}>
        <Section>
          <Logo theme={theme} color={c.heading} />
        </Section>
        <Section style={gap}>
          <Heading
            as="h1"
            className="sk-heading"
            style={{
              ...flat,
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
              style={{ ...flat, marginTop: 10, fontSize: 15, color: c.text }}
            >
              {ct.intro}
            </Text>
          ) : null}
        </Section>
        {ct.team ? (
          <Section style={gap}>
            <Text className="sk-text" style={{ ...flat, fontSize: 15, color: c.text }}>
              <strong className="sk-heading" style={{ fontWeight: 600, color: c.heading }}>
                {ct.team.name}
              </strong>
              {ct.team.detail ? (
                <span className="sk-muted" style={{ color: c.muted }}>
                  {" · "}
                  {ct.team.detail}
                </span>
              ) : null}
            </Text>
          </Section>
        ) : null}
        {ct.steps?.length ? (
          <Section style={gap}>
            {ct.steps.map((s) => (
              <Row key={s.n}>
                <Column style={{ width: 28, paddingBottom: 12, verticalAlign: "top" }}>
                  <Text
                    className="sk-brand-ink"
                    style={{ ...flat, fontFamily: MONO, fontSize: 13, color: c.brandInk }}
                  >
                    {s.n}.
                  </Text>
                </Column>
                <Column style={{ paddingBottom: 12, verticalAlign: "top" }}>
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
            <Row align={undefined} width={undefined}>
              <Column
                className="sk-surface sk-line"
                style={{
                  padding: "10px 16px",
                  border: `1px solid ${c.line}`,
                  borderRadius: r,
                  backgroundColor: c.surface,
                }}
              >
                <Text
                  className="sk-heading"
                  style={{
                    ...flat,
                    ...codeStyle(ct.code, { size: 24, spacing: 4, room: 238 }),
                    color: c.heading,
                  }}
                >
                  {ct.code}
                </Text>
              </Column>
            </Row>
            {ct.expiry ? (
              <Text
                className="sk-muted"
                style={{ ...flat, marginTop: 10, fontSize: 14, lineHeight: "20px", color: c.muted }}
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
              className="sk-brand sk-button"
              style={{
                padding: "10px 20px",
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
              <Fallback url={ct.button.url} label={ct.fallback} muted={c.muted} ink={c.brandInk} />
            ) : null}
          </Section>
        ) : null}
        {ct.rows?.length ? (
          <Section style={gap}>
            {ct.rowsTitle ? (
              <Text
                className="sk-heading"
                style={{
                  ...flat,
                  fontSize: 13,
                  lineHeight: "20px",
                  fontWeight: 600,
                  color: c.heading,
                }}
              >
                {ct.rowsTitle}
              </Text>
            ) : null}
            {ct.rows.map((row) => (
              <Text
                key={row.label}
                className="sk-muted"
                style={{ ...flat, fontSize: 13, lineHeight: "20px", color: c.muted }}
              >
                {rowText(row, locale)}
              </Text>
            ))}
          </Section>
        ) : null}
        {ct.note ? (
          <Section style={gap}>
            <Text
              className="sk-muted"
              style={{ ...flat, fontSize: 14, lineHeight: "20px", color: c.muted }}
            >
              {ct.note}
            </Text>
          </Section>
        ) : null}
        <Section style={gap}>
          <Section className="sk-line" style={{ borderTop: `1px solid ${c.line}`, paddingTop: 16 }}>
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
        </Section>
      </Container>
    </Shell>
  );
}
