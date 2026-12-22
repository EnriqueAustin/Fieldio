// Renders public/og.png (1200x630 share card) and public/apple-touch-icon.png.
// Uses the Playwright already installed at the Fieldio repo root.
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.resolve(here, "../../../../package.json"));
const { chromium } = require("playwright");

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.goto(pathToFileURL(path.join(here, "og.html")).href);
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: path.join(here, "../public/og.png") });

await page.setViewportSize({ width: 180, height: 180 });
await page.goto(pathToFileURL(path.join(here, "../public/favicon.svg")).href);
await page.screenshot({ path: path.join(here, "../public/apple-touch-icon.png"), omitBackground: false });
await browser.close();
console.log("Wrote public/og.png and public/apple-touch-icon.png");
