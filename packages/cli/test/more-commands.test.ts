import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { examples, magicLink, sendkoraTheme } from "@sendkora/templates";
import { createElement } from "react";
import { render } from "react-email";
import { type Io, run } from "../src/cli.ts";

// Inside the package, so configs that import @sendkora/templates resolve.
const made: string[] = [];
const app = (config?: string) => {
  const dir = mkdtempSync(join(import.meta.dir, "tmp-"));
  made.push(dir);
  if (config) writeFileSync(join(dir, "sendkora.config.ts"), config);
  return dir;
};
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const config = (
  template: string,
  theme: string,
  extra = "",
) => `import { defineConfig } from "@sendkora/templates";
export default defineConfig({ template: "${template}", theme: ${theme}, locale: "fr"${extra} });
`;

interface Sent {
  url: string;
  body: { HTML?: string; Subject?: string; To?: { Email: string }[] };
}

function mailpit(up = true) {
  const sent: Sent[] = [];
  const fake = (async (input: string | URL | Request, init?: RequestInit) => {
    if (!up) throw new TypeError("fetch failed");
    const url = String(input);
    if (url.includes("logo"))
      return url.includes("missing")
        ? new Response("", { status: 404 })
        : new Response("", {
            headers: { "content-type": url.endsWith("svg") ? "image/svg+xml" : "image/png" },
          });
    if (url.endsWith("/api/v1/send")) sent.push({ url, body: JSON.parse(String(init?.body)) });
    if (url.endsWith("/api/v1/message/latest/html-check"))
      return Response.json({
        Total: { Supported: 94.026 },
        Warnings: ["text-align", "line-height", "display", "width"].map((Title) => ({ Title })),
      });
    return Response.json({ ID: "m1", Version: "v1.27" });
  }) as typeof fetch;
  return { sent, fetch: fake };
}

async function cli(argv: string[], cwd: string, fetch?: typeof globalThis.fetch) {
  const out: string[] = [];
  const err: string[] = [];
  const io: Io = { cwd, out: (s) => out.push(s), err: (s) => err.push(s), fetch };
  const code = await run(argv, io);
  return { code, out: out.join("\n"), err: err.join("\n") };
}

describe("sendkora add", () => {
  test("copies a model that only imports packages, renamed CardEmail", async () => {
    const dir = app();
    const { code, out } = await cli(["add", "card"], dir);
    expect(code).toBe(0);
    const file = join(dir, "emails", "card.tsx");
    const source = readFileSync(file, "utf8");
    expect(source).not.toMatch(/from "\.\.?\//);
    expect(source).toContain('from "@sendkora/templates"');
    expect(source).toContain("export function CardEmail(");
    expect(out).toContain("template: CardEmail");
    const { CardEmail } = await import(file);
    const content = magicLink(examples.fr["magic-link"], {
      theme: sendkoraTheme,
      locale: "fr",
      timeZone: "UTC",
    });
    const html = await render(
      createElement(CardEmail, { theme: sendkoraTheme, content, locale: "fr" }),
    );
    expect(html).toContain(content.title);
  });

  test("does not overwrite without --force", async () => {
    const dir = app();
    await cli(["add", "card"], dir);
    const file = join(dir, "emails", "card.tsx");
    writeFileSync(file, "// mine");
    const again = await cli(["add", "card"], dir);
    expect(again.code).toBe(1);
    expect(readFileSync(file, "utf8")).toBe("// mine");
    expect((await cli(["add", "card", "--force"], dir)).code).toBe(0);
    expect(readFileSync(file, "utf8")).not.toBe("// mine");
  });

  test("uses emailsDir from the config", async () => {
    const dir = app(
      config("card", '{ name: "Nuvia", brand: "#1D4ED8" }', ', emailsDir: "src/mail"'),
    );
    expect((await cli(["add", "ticket"], dir)).code).toBe(0);
    expect(existsSync(join(dir, "src", "mail", "ticket.tsx"))).toBe(true);
  });
});

describe("sendkora preview", () => {
  test("sends one content to Mailpit with the configured model", async () => {
    const dir = app(config("ticket", '{ name: "Nuvia", brand: "#1D4ED8" }'));
    const box = mailpit();
    const { code, out } = await cli(["preview", "verification-code"], dir, box.fetch);
    expect(code).toBe(0);
    expect(box.sent).toHaveLength(1);
    expect(box.sent[0]?.body.HTML).toContain("Votre code");
    expect(box.sent[0]?.body.HTML).toContain("Nuvia");
    expect(out).toContain("http://localhost:8025");
  });

  test("sends the five contents without a config, in the Sendkora theme", async () => {
    const box = mailpit();
    const { code } = await cli(["preview", "--to", "me@example.com"], app(), box.fetch);
    expect(code).toBe(0);
    expect(box.sent).toHaveLength(5);
    expect(box.sent[0]?.body.To?.[0]?.Email).toBe("me@example.com");
    expect(box.sent[0]?.body.HTML).toContain("Sendkora");
  });

  test("prints Mailpit's HTML check score and what costs the most", async () => {
    const box = mailpit();
    const { out } = await cli(["preview", "welcome"], app(), box.fetch);
    expect(out).toContain(
      "Sent welcome: HTML check 94.0%, most costly: text-align, line-height, display\n",
    );
    // A Mailpit that cannot answer: the email is sent all the same.
    const without = (async (input: string | URL | Request, init?: RequestInit) =>
      String(input).endsWith("/html-check")
        ? new Response("404 page not found", { status: 404 })
        : box.fetch(input, init)) as typeof fetch;
    const old = await cli(["preview", "welcome"], app(), without);
    expect(old.code).toBe(0);
    expect(old.out).toContain("Sent welcome\n");
  });

  test("says how to start Mailpit when it is down", async () => {
    const { code, err } = await cli(["preview"], app(), mailpit(false).fetch);
    expect(code).toBe(1);
    expect(err).toContain(
      "Mailpit is not answering at http://localhost:8025. Start it: docker run -p 8025:8025 -p 1025:1025 axllent/mailpit",
    );
  });

  test("an unknown content lists the contents", async () => {
    const { code, err } = await cli(["preview", "nope"], app(), mailpit().fetch);
    expect(code).toBe(1);
    expect(err).toContain("verification-code, magic-link");
  });
});

describe("sendkora doctor", () => {
  test("checks the config, theme, logo, renderer and Mailpit", async () => {
    const dir = app(
      config(
        "card",
        '{ name: "Nuvia", brand: "#1D4ED8", logo: { src: "https://nuvia.example/logo.png", width: 200, height: 40 } }',
      ),
    );
    const { code, out } = await cli(["doctor"], dir, mailpit().fetch);
    expect(code).toBe(0);
    for (const label of ["Configuration", "Template", "Theme", "Logo", "Renderer", "Mailpit"])
      expect(out).toMatch(new RegExp(`✓ ${label}`));
    expect(out).toMatch(/\d+(\.\d)?:1/);
    expect(out).toContain("Provider and DNS checks come with sendkora domains.");
  });

  test("a low-contrast button is a warning, an http logo an error", async () => {
    const dir = app(
      config(
        "card",
        '{ name: "Miel", brand: "#F2B13A", brandForeground: "#FFFFFF", logo: { src: "http://miel.example/logo.png", width: 200, height: 40 } }',
      ),
    );
    const { code, out } = await cli(["doctor"], dir, mailpit(false).fetch);
    expect(code).toBe(1);
    expect(out).toMatch(/! Theme/);
    expect(out).toMatch(/✗ Logo/);
    expect(out).toMatch(/! Mailpit/);
  });

  test("the logo is an address that answers with a picture, never an attachment", async () => {
    const check = async (src: string) => {
      const theme = `{ name: "Nuvia", brand: "#1D4ED8", logo: { src: "${src}", width: 200, height: 40 } }`;
      const { code, out } = await cli(["doctor"], app(config("card", theme)), mailpit().fetch);
      return `${code} ${out.split("\n").find((shown) => shown.includes("Logo"))}`;
    };
    expect(await check("https://nuvia.example/logo.png")).toMatch(/^0 ✓/);
    expect(await check("http://localhost:3000/logo.png")).toMatch(/^0 ! .*production/);
    expect(await check("https://nuvia.example/missing-logo.png")).toMatch(/^0 ! .*public folder/);
    expect(await check("https://nuvia.example/logo.svg")).toMatch(/^1 ✗ .*PNG only/);
    expect(await check("cid:logo")).toMatch(/^1 ✗ .*never attach/);
  });
});
