import type { ReactElement } from "react";
import { Column, Container, Heading, Hr, Link, Row, Section, Text } from "react-email";
import { footerLine, Logo, MONO, type ModelProps, rowText, Shell, Unsubscribe } from "../shell.tsx";
import { palette } from "../theme.ts";

/** editorial: a large title, an accent rule down the side, and a link instead of a button. */
export function Editorial({ theme, content: ct, locale }: ModelProps): ReactElement {
  const c = palette(theme, "light");
  // Not `margin: 0`: React Email writes each side anyway, the shorthand would only repeat them.
  const flat = { marginTop: 0, marginBottom: 0 };
  const small = { ...flat, fontSize: 13, lineHeight: "20px" };
  const body = Boolean(ct.team || ct.steps?.length || ct.code || ct.button || ct.rows?.length);
  return (
    <Shell
      theme={theme}
      content={ct}
      locale={locale}
      background={c.paper}
      backgroundClass="sk-paper"
    >
      <Container style={{ maxWidth: 520, padding: "48px 24px 40px" }}>
        <Section>
          <Row>
            <Column style={{ verticalAlign: "middle" }}>
              <Logo theme={theme} color={c.heading} />
            </Column>
            <Column style={{ verticalAlign: "middle", textAlign: "right" }}>
              {ct.label ? (
                <Text className="sk-muted" style={{ ...small, color: c.muted }}>
                  {ct.label}
                </Text>
              ) : null}
            </Column>
          </Row>
          <Hr
            className="sk-line"
            style={{ ...flat, marginTop: 20, borderColor: c.line, borderTopWidth: 1 }}
          />
        </Section>
        <Section style={{ paddingTop: 32 }}>
          <Heading
            as="h1"
            className="sk-heading"
            style={{
              ...flat,
              fontFamily: theme.fontHeading,
              fontSize: 34,
              lineHeight: "40px",
              fontWeight: 500,
              color: c.heading,
            }}
          >
            {ct.title}
          </Heading>
          {ct.intro ? (
            <Text
              className="sk-text"
              style={{ ...flat, marginTop: 12, fontSize: 17, lineHeight: "28px", color: c.text }}
            >
              {ct.intro}
            </Text>
          ) : null}
        </Section>
        {body ? (
          <Section style={{ paddingTop: 32 }}>
            <Section
              className="sk-accent-rule"
              style={{ borderLeft: `3px solid ${c.accent}`, paddingLeft: 20 }}
            >
              {ct.team ? (
                <Section style={{ paddingBottom: 20 }}>
                  <Text
                    className="sk-heading"
                    style={{
                      ...flat,
                      fontFamily: theme.fontHeading,
                      fontSize: 20,
                      lineHeight: "28px",
                      color: c.heading,
                    }}
                  >
                    {ct.team.name}
                  </Text>
                  {ct.team.detail ? (
                    <Text
                      className="sk-muted"
                      style={{ ...flat, fontSize: 14, lineHeight: "20px", color: c.muted }}
                    >
                      {ct.team.detail}
                    </Text>
                  ) : null}
                </Section>
              ) : null}
              {ct.steps?.length ? (
                <Section style={{ paddingBottom: 4 }}>
                  {ct.steps.map((s) => (
                    <Row key={s.n} style={{ marginBottom: 20 }}>
                      <Column style={{ width: 40, verticalAlign: "top" }}>
                        <Text
                          className="sk-brand-ink"
                          style={{
                            ...flat,
                            fontFamily: theme.fontHeading,
                            fontSize: 28,
                            lineHeight: "32px",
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
                <Section style={{ paddingBottom: ct.button || ct.rows?.length ? 20 : 0 }}>
                  <Text
                    className="sk-heading"
                    style={{
                      ...flat,
                      fontFamily: MONO,
                      fontSize: 30,
                      lineHeight: "38px",
                      fontWeight: 600,
                      letterSpacing: 4,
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
                <Section style={{ paddingBottom: ct.rows?.length ? 20 : 0 }}>
                  <Link
                    href={ct.button.url}
                    className="sk-brand-ink"
                    style={{
                      fontSize: 16,
                      lineHeight: "24px",
                      fontWeight: 600,
                      color: c.brandInk,
                      textDecoration: "underline",
                      textUnderlineOffset: 4,
                    }}
                  >
                    {`${ct.button.label} →`}
                  </Link>
                  {ct.fallback ? (
                    <Text className="sk-muted" style={{ ...small, marginTop: 10, color: c.muted }}>
                      {ct.fallback}
                      <br />
                      <Link
                        href={ct.button.url}
                        className="sk-muted"
                        style={{ color: c.muted, wordBreak: "break-all" }}
                      >
                        {ct.button.url}
                      </Link>
                    </Text>
                  ) : null}
                </Section>
              ) : null}
              {ct.rows?.length ? (
                <Section>
                  {ct.rowsTitle ? (
                    <Text
                      className="sk-heading"
                      style={{ ...small, fontWeight: 600, color: c.heading }}
                    >
                      {ct.rowsTitle}
                    </Text>
                  ) : null}
                  {ct.rows.map((row) => (
                    <Text key={row.label} className="sk-muted" style={{ ...small, color: c.muted }}>
                      {rowText(row, locale)}
                    </Text>
                  ))}
                </Section>
              ) : null}
            </Section>
          </Section>
        ) : null}
        {ct.note ? (
          <Section style={{ paddingTop: 32 }}>
            <Text
              className="sk-muted"
              style={{ ...flat, fontSize: 14, lineHeight: "20px", color: c.muted }}
            >
              {ct.note}
            </Text>
          </Section>
        ) : null}
        <Section style={{ paddingTop: 32 }}>
          <Hr className="sk-line" style={{ ...flat, borderColor: c.line, borderTopWidth: 1 }} />
          <Text
            className="sk-muted"
            style={{ ...flat, marginTop: 16, fontSize: 12, lineHeight: "18px", color: c.muted }}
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
