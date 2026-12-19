import { defineConfig } from "astro/config";
import react from "@astrojs/react";
import sitemap from "@astrojs/sitemap";
import tailwindcss from "@tailwindcss/vite";

// Netlify sets URL at build time; Open Graph tags need an absolute origin.
const site = process.env.URL ?? process.env.SITE_URL ?? "https://fieldio.netlify.app";

export default defineConfig({
  site,
  integrations: [react(), sitemap()],
  vite: { plugins: [tailwindcss()] },
});
