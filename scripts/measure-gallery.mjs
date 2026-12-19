// Runs under Node (Playwright hangs under Bun on Windows): measures every rendered email at
// 600 px and takes the README images. Prints { "<model>/<file>": height } on stdout.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";

const gallery = process.argv[2];
const images = process.argv[3]?.split(",") ?? [];
const browser = await chromium.launch();
const heights = {};
try {
  // A short viewport: scrollHeight would otherwise never be less than the window.
  const page = await browser.newPage({ viewport: { width: 600, height: 100 } });
  for (const model of readdirSync(join(gallery, "e"))) {
    for (const file of readdirSync(join(gallery, "e", model))) {
      await page.goto(pathToFileURL(join(gallery, "e", model, file)).href, { waitUntil: "load" });
      await page.evaluate(() => document.fonts.ready);
      heights[`${model}/${file.replace(/\.html$/, "")}`] = await page.evaluate(
        () => document.documentElement.scrollHeight,
      );
    }
  }
  const retina = await browser.newPage({
    viewport: { width: 600, height: 100 },
    deviceScaleFactor: 2,
  });
  for (const entry of images) {
    const [model, file] = entry.split("/");
    await retina.goto(pathToFileURL(join(gallery, "e", model, `${file}.html`)).href, {
      waitUntil: "load",
    });
    await retina.evaluate(() => document.fonts.ready);
    await retina.screenshot({ path: join(gallery, "images", `${model}.png`), fullPage: true });
  }
} finally {
  await browser.close();
}
process.stdout.write(JSON.stringify(heights));
