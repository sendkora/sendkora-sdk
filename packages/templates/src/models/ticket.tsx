import { Fragment, type ReactElement } from "react";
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
  // "482 913" to the eye, "482913" once copied: the groups are set apart without a space.
  const code = ct.codeGrouped ?? ct.code ?? "";
  const groups = code.replaceAll(" ", "") === ct.code ? code.split(" ") : [code];
  const above = Boolean(ct.team || ct.steps?.length);
  return (
    <Shell
      theme={theme}
      content={ct}
      locale={locale}
      background={c.surface}
      backgroundClass="sk-canvas"
    >
      <Container tdClassName="sk-page" style={{ maxWidth: 520, padding: "40px 16px" }}>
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
          <Section tdClassName="sk-box" style={{ padding: "32px 28px 28px" }}>
            <Row>
              <Column className="sk-stack" style={{ float: "left", verticalAlign: "middle" }}>
                <Logo theme={theme} color={c.heading} />
              </Column>
              {ct.label ? (
                <Column
                  className="sk-stack sk-aside"
                  style={{
                    float: "right",
                    paddingLeft: 16,
                    verticalAlign: "middle",
                    textAlign: "right",
                  }}
                >
                  <Text
                    className="sk-muted"
                    style={{ ...mono, lineHeight: "24px", color: c.muted }}
                  >
                    {ct.label}
                  </Text>
                </Column>
              ) : null}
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
            {above || ct.code || ct.button ? (
              <Section style={{ paddingTop: 28 }}>
                <Section
                  className="sk-panel"
                  style={{
                    padding: "28px 12px",
                    borderRadius: r,
                    backgroundColor: c.panel,
                    textAlign: "center",
                  }}
                >
                  {ct.team ? (
                    <Row align="center" width={undefined}>
                      <Column style={{ width: 48 }}>
                        <Row width={48}>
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
                      </Column>
                      <Column
                        style={{ paddingLeft: 14, verticalAlign: "middle", textAlign: "left" }}
                      >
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
                    <Section
                      tdClassName="sk-steps"
                      style={{ padding: "0 12px", textAlign: "left" }}
                    >
                      {ct.steps.map((s) => (
                        <Row key={s.n}>
                          <Column style={{ width: 40, paddingBottom: 12, verticalAlign: "top" }}>
                            <Text
                              className="sk-brand-ink"
                              style={{
                                ...mono,
                                fontSize: 13,
                                lineHeight: "24px",
                                color: c.brandInk,
                              }}
                            >
                              {s.n.padStart(2, "0")}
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
                    <>
                      <Text
                        className="sk-muted"
                        style={{ ...mono, marginTop: above ? 16 : 0, color: c.muted }}
                      >
                        {STRINGS[locale].yourCode}
                      </Text>
                      <Text
                        className="sk-heading"
                        style={{
                          ...codeStyle(groups.join(""), {
                            size: 44,
                            spacing: 2,
                            room: 206 - 16 * (groups.length - 1),
                          }),
                          marginTop: 8,
                          marginBottom: 8,
                          color: c.heading,
                        }}
                      >
                        {groups.map((group, i) => (
                          <Fragment key={groups.slice(0, i + 1).join("")}>
                            {group.slice(0, -1)}
                            <span style={i < groups.length - 1 ? { letterSpacing: 18 } : undefined}>
                              {group.slice(-1)}
                            </span>
                          </Fragment>
                        ))}
                      </Text>
                      {ct.expiry ? (
                        <Text className="sk-muted" style={{ ...small, color: c.muted }}>
                          {ct.expiry}
                        </Text>
                      ) : null}
                    </>
                  ) : null}
                  {ct.button ? (
                    <Text style={{ ...flat, marginTop: above || ct.code ? 16 : 0 }}>
                      <Button
                        href={ct.button.url}
                        className="sk-brand sk-button"
                        style={{
                          padding: "12px 20px",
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
                </Section>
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
            <Section style={{ padding: "0 12px" }}>
              {/* The ticket's tear line; the side notches of the design need absolute positioning. */}
              <Section
                className="sk-line"
                tdClassName="sk-stub"
                style={{ borderTop: `2px dashed ${c.line}`, padding: "20px 16px 28px" }}
              >
                {receipt.map((row) => (
                  <Row key={row.label}>
                    <Column style={{ width: "36%", paddingBottom: 8, verticalAlign: "top" }}>
                      <Text className="sk-muted" style={{ ...mono, color: c.muted }}>
                        {row.label}
                      </Text>
                    </Column>
                    <Column
                      style={{
                        paddingBottom: 8,
                        verticalAlign: "top",
                        textAlign: "right",
                        wordBreak: "break-word",
                      }}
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
                    style={{ ...small, marginTop: receipt.length ? 8 : 0, color: c.muted }}
                  >
                    {ct.note}
                  </Text>
                ) : null}
              </Section>
            </Section>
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
