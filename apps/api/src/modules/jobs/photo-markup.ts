import sharp from "sharp";
import { z } from "zod";

// Hex values live server-side so a client can never inject markup into the SVG.
export const MARKUP_COLORS = {
  red: "#ef4444",
  yellow: "#facc15",
  white: "#ffffff",
} as const;

export const PHOTO_TAGS = ["BEFORE", "AFTER"] as const;
export const photoTagSchema = z.enum(PHOTO_TAGS).nullable();

const point = z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]);

/** Strokes in coordinates relative to the photo (0–1), width relative to its longer side. */
export const markupSchema = z.object({
  strokes: z
    .array(
      z.object({
        color: z.enum(["red", "yellow", "white"]),
        width: z.number().min(0.002).max(0.05),
        points: z.array(point).min(1).max(2000),
      }),
    )
    .min(1)
    .max(200)
    .refine((strokes) => strokes.reduce((n, s) => n + s.points.length, 0) <= 20_000, 'Too much drawing to save'),
});
export type Markup = z.infer<typeof markupSchema>;

/** Draws the strokes onto the photo and returns a JPEG. EXIF rotation is applied first so strokes land where they were drawn. */
export async function renderMarkup(
  original: Buffer,
  markup: Markup,
): Promise<Buffer> {
  const base = await sharp(original).rotate().toBuffer();
  const { width = 0, height = 0 } = await sharp(base).metadata();
  if (!width || !height) throw new Error("Unreadable image");
  const longSide = Math.max(width, height);

  const shapes = markup.strokes.map((s) => {
    const stroke = MARKUP_COLORS[s.color];
    const w = (s.width * longSide).toFixed(1);
    if (s.points.length === 1) {
      const [x, y] = s.points[0];
      return `<circle cx="${(x * width).toFixed(1)}" cy="${(y * height).toFixed(1)}" r="${(Number(w) / 2).toFixed(1)}" fill="${stroke}"/>`;
    }
    const pts = s.points
      .map(([x, y]) => `${(x * width).toFixed(1)},${(y * height).toFixed(1)}`)
      .join(" ");
    return `<polyline points="${pts}" fill="none" stroke="${stroke}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${shapes.join("")}</svg>`;

  return sharp(base)
    .composite([{ input: Buffer.from(svg), top: 0, left: 0 }])
    .jpeg({ quality: 88 })
    .toBuffer();
}
