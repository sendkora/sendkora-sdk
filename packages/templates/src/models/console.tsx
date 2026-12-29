import type { ReactElement } from "react";
import { Button, Column, Container, Heading, Row, Section, Text } from "react-email";
import { STRINGS } from "../content.ts";
import {
  codeStyle,
  Fallback,
  footerLine,
  Logo,
  MONO,
  type ModelProps,
  Shell,
  Unsubscribe,
} from "../shell.tsx";
import { palette } from "../theme.ts";

const PANEL = "#141416";
const EDGE = "#27272A";

/** console: dark in every client, monospaced labels, the accent marks the steps. */
export function Console({ theme, content: ct, locale }: ModelProps): ReactElement {
  const d = palette(theme, "dark");
  // Not `margin: 0`: React Email writes each side anyway, the shorthand would only repeat them.
  const flat = { marginTop: 0, marginBottom: 0 };
  const t = STRINGS[locale];
  const r = theme.radius;
  const mono = { ...flat, fontFamily: MONO, fontSize: 12, lineHeight: "18px" };
  const rows = ct.rows?.length ? ct.rows : undefined;
  const meta = rows ? [] : (ct.meta ?? []);
  const panel = Boolean(ct.code || ct.team || rows || ct.steps?.length);
  const gap = { paddingTop: 28 };
  return (
    <Shell theme={theme} content={ct} locale={locale} scheme="dark-first" background={d.canvas}>
      <Container tdClassName="sk-sheet" style={{ maxWidth: 520, padding: "40px 24px" }}>
        <Section>
          <Row>
            <Column className="sk-stack" style={{ float: "left", verticalAlign: "middle" }}>
              <Logo theme={theme} color={d.heading} onDark />
            </Column>
            {theme.domain ? (
              <Column
                className="sk-stack sk-aside"
                style={{
                  float: "right",
                  paddingLeft: 16,
                  verticalAlign: "middle",
                  textAlign: "right",
                }}
              >
                <Text style={{ ...mono, lineHeight: "24px", color: d.muted }}>{theme.domain}</Text>
              </Column>
            ) : null}
          </Row>
        </Section>
        <Section style={gap}>
          {ct.label ? (
            <Text style={{ ...mono, fontSize: 13, lineHeight: "20px", color: d.accent }}>
              {`› ${ct.label}`}
            </Text>
          ) : null}
          <Heading
            as="h1"
            style={{
              ...flat,
              marginTop: 8,
              fontFamily: theme.fontHeading,
              fontSize: 24,
              lineHeight: "32px",
              fontWeight: 600,
              color: d.heading,
            }}
          >
            {ct.title}
          </Heading>
          {ct.intro ? (
            <Text style={{ ...flat, marginTop: 8, fontSize: 15, color: d.text }}>{ct.intro}</Text>
          ) : null}
        </Section>
        {panel ? (
          <Section style={gap}>
            <Section
              style={{
                padding: 20,
                border: `1px solid ${EDGE}`,
                borderRadius: r,
                backgroundColor: PANEL,
              }}
            >
              {ct.team ? (
                <Section style={{ paddingBottom: 16 }}>
                  <Text style={{ ...mono, color: d.muted }}>{t.teamLabel}</Text>
                  <Text style={{ ...flat, fontSize: 15, fontWeight: 600, color: d.heading }}>
                    {ct.team.name}
                  </Text>
                  {ct.team.detail ? (
                    <Text style={{ ...flat, fontSize: 13, lineHeight: "20px", color: d.muted }}>
                      {ct.team.detail}
                    </Text>
                  ) : null}
                </Section>
              ) : null}
              {ct.steps?.length ? (
                <Section style={{ paddingBottom: 4 }}>
                  {ct.steps.map((s) => (
                    <Row key={s.n}>
                      <Column style={{ width: 36, paddingBottom: 12, verticalAlign: "top" }}>
                        <Text
                          style={{ ...mono, fontSize: 13, lineHeight: "24px", color: d.accent }}
                        >
                          {`[${s.n}]`}
                        </Text>
                      </Column>
                      <Column style={{ paddingBottom: 12, verticalAlign: "top" }}>
                        <Text style={{ ...flat, fontSize: 15, fontWeight: 600, color: d.heading }}>
                          {s.title}
                        </Text>
                        <Text style={{ ...flat, fontSize: 14, lineHeight: "20px", color: d.muted }}>
                          {s.text}
                        </Text>
                      </Column>
                    </Row>
                  ))}
                </Section>
              ) : null}
              {ct.code ? (
                <Section style={{ paddingBottom: rows ? 16 : 0 }}>
                  <Text style={{ ...mono, color: d.muted }}>{t.codeLabel}</Text>
                  <Text
                    style={{
                      ...codeStyle(ct.code, { size: 32, spacing: 4, room: 230 }),
                      marginTop: 4,
                      marginBottom: 4,
                      color: d.heading,
                    }}
                  >
                    {ct.code}
                  </Text>
                  {ct.expiry ? <Text style={{ ...mono, color: d.muted }}>{ct.expiry}</Text> : null}
                </Section>
              ) : null}
              {rows ? (
                <Section>
                  {ct.rowsTitle ? (
                    <Text style={{ ...mono, marginBottom: 6, color: d.muted }}>{ct.rowsTitle}</Text>
                  ) : null}
                  {rows.map((row) => (
                    <Row key={row.label}>
                      <Column style={{ width: 96, verticalAlign: "top" }}>
                        <Text style={{ ...mono, color: d.muted }}>{row.label}</Text>
                      </Column>
                      <Column style={{ verticalAlign: "top", wordBreak: "break-word" }}>
                        <Text style={{ ...mono, color: d.heading }}>{row.value}</Text>
                      </Column>
                    </Row>
                  ))}
                </Section>
              ) : null}
            </Section>
          </Section>
        ) : null}
        {ct.button ? (
          <Section style={gap}>
            <Button
              href={ct.button.url}
              className="sk-button"
              style={{
                padding: "12px 24px",
                borderRadius: r,
                backgroundColor: d.brand,
                color: d.brandFg,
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
                muted={d.muted}
                ink={d.brandInk}
                dark
              />
            ) : null}
          </Section>
        ) : null}
        {meta.length ? (
          <Section style={gap}>
            {meta.map((row) => (
              <Row key={row.label}>
                <Column style={{ width: 112, paddingBottom: 6, verticalAlign: "top" }}>
                  <Text style={{ ...mono, color: d.muted }}>{row.label}</Text>
                </Column>
                <Column style={{ paddingBottom: 6, verticalAlign: "top", wordBreak: "break-word" }}>
                  <Text style={{ ...mono, color: d.text }}>{row.value}</Text>
                </Column>
              </Row>
            ))}
          </Section>
        ) : null}
        {ct.note ? (
          <Section style={gap}>
            <Text style={{ ...flat, fontSize: 13, lineHeight: "20px", color: d.muted }}>
              {ct.note}
            </Text>
          </Section>
        ) : null}
        <Section style={gap}>
          <Section style={{ borderTop: `1px solid ${EDGE}`, paddingTop: 16 }}>
            <Text style={{ ...mono, color: d.muted }}>{footerLine(theme)}</Text>
            <Text style={{ ...mono, marginTop: 4, color: d.muted }}>{ct.reason}</Text>
            <Unsubscribe content={ct} color={d.muted} dark mono />
          </Section>
        </Section>
      </Container>
    </Shell>
  );
}
