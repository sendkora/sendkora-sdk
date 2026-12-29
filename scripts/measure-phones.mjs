// node scripts/measure-phones.mjs <folder>: lays out each email of the folder on phone screens and
// prints what is wrong with it, as JSON. Under Node: Playwright hangs under Bun on Windows.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const folder = process.argv[2];
const WIDTHS = [320, 360, 390, 430];

// The same widths on every machine, and those of the widest phone fonts (SF Mono, Inter).
const face = (family, weight, ...fonts) =>
  `@font-face{font-family:"${family}";font-weight:${weight};src:${fonts.map((font) => `local("${font}")`).join(",")};size-adjust:105%}`;
const FONTS = `<style>${[
  ...["-apple-system", "Inter"].flatMap((family) => [
    face(family, "100 500", "Arial", "Liberation Sans"),
    face(family, "501 900", "Arial Bold", "Liberation Sans Bold"),
  ]),
  face("ui-monospace", "100 500", "Courier New", "Liberation Mono"),
  face("ui-monospace", "501 900", "Courier New Bold", "Liberation Mono Bold"),
].join("")}</style>`;
const PIXEL = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");

/** Runs in the page. */
function problems({ code, app, phoneRules }) {
  const found = [];
  const root = document.documentElement;
  if (root.scrollWidth > root.clientWidth) found.push("wider than the screen");
  const visible = (element) => element.getClientRects().length > 0;
  const box = (element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return range;
  };
  const lines = (element) => {
    const middles = [...box(element).getClientRects()]
      .filter((rect) => rect.width > 0)
      .map((rect) => rect.top + rect.height / 2);
    return middles.filter((y, i) => middles.findIndex((other) => Math.abs(other - y) < 6) === i)
      .length;
  };
  const texts = [...document.querySelectorAll("p,h1,a")].filter(visible);
  const text = (element) => element.textContent.trim();

  for (const element of texts.filter((each) => code && text(each) === code)) {
    const cell = element.closest("td");
    const style = getComputedStyle(cell);
    const room =
      cell.clientWidth -
      Number.parseFloat(style.paddingLeft) -
      Number.parseFloat(style.paddingRight);
    if (lines(element) > 1) found.push("the code is on several lines");
    if (box(element).getBoundingClientRect().width > room + 1) found.push("the code sticks out");
  }

  const logo = [...document.images].find(visible) ?? texts.find((each) => text(each) === app);
  if (lines(logo) > 1) found.push("the app's name is on several lines");
  const mark =
    logo.tagName === "IMG" ? logo.getBoundingClientRect() : box(logo).getBoundingClientRect();
  for (const element of texts) {
    const { left, top, bottom } = box(element).getBoundingClientRect();
    if (element === logo || left < mark.right || top >= mark.bottom || bottom <= mark.top) continue;
    if (lines(element) > 1) found.push(`"${text(element)}" is squeezed next to the logo`);
    if (left - mark.right < 12) found.push(`"${text(element)}" touches the logo`);
  }

  // Without the phone rules, a long label may take two lines on the narrowest screens.
  for (const button of texts.filter((each) => each.classList.contains("sk-button")))
    if (phoneRules && lines(button) > 1) found.push(`the button "${text(button)}" is on two lines`);
  return found;
}

const jobs = readdirSync(folder).flatMap((file) => {
  const html = readFileSync(join(folder, file), "utf8");
  const [, code, app] = /^<!--(.*?)\|(.*?)-->/.exec(html);
  return WIDTHS.flatMap((width) =>
    // Gmail drops the <style> block for the accounts that are not Google's.
    [true, false].map((phoneRules) => ({ file, html, width, code, app, phoneRules })),
  );
});
const browser = await chromium.launch();
const found = [];
await Promise.all(
  Array.from({ length: 6 }, async () => {
    const page = await browser.newPage();
    await page.route("**/*", (route) => route.fulfill({ contentType: "image/gif", body: PIXEL }));
    for (let job = jobs.pop(); job; job = jobs.pop()) {
      const { file, width, phoneRules } = job;
      const html = job.html.replace(/<link[^>]*>/g, "");
      await page.setViewportSize({ width, height: 600 });
      await page.setContent(
        (phoneRules ? html : html.replace(/<style[\s\S]*?<\/style>/g, "")).replace(
          "</head>",
          `${FONTS}</head>`,
        ),
      );
      for (const problem of await page.evaluate(problems, job))
        found.push(
          `${file} at ${width} px${phoneRules ? "" : ", without phone rules"}: ${problem}`,
        );
    }
  }),
);
await browser.close();
console.log(JSON.stringify(found.sort()));
