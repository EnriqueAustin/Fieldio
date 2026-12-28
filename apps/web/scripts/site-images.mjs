// Resizes the website's app screenshots into public/site.
//   node scripts/site-images.mjs <folder with desktop/ and phone/ PNGs>
import { mkdirSync, readdirSync } from "node:fs";
import { join, parse, resolve } from "node:path";
import sharp from "sharp";

const source = process.argv[2];
if (!source) throw new Error("Pass the folder that holds desktop/ and phone/.");
const out = resolve(import.meta.dirname, "../public/site");
mkdirSync(out, { recursive: true });

for (const [folder, widths] of [["phone", [240, 400, 720, 1080]], ["desktop", [800, 1200, 1800, 2400]]]) {
    for (const file of readdirSync(join(source, folder)).filter((f) => f.endsWith(".png"))) {
        const name = parse(file).name.replace(/^\d+-/, "desktop-");
        const image = sharp(join(source, folder, file));
        const { width, height } = await image.metadata();
        await Promise.all(widths.map((w) => image.clone().resize({ width: w }).webp({ quality: 78 }).toFile(join(out, `${name}-${w}.webp`))));
        console.log(name, `${width}x${height}`);
    }
}
