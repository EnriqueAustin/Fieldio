# Fieldio landing page

Static marketing site for Fieldio. Design reasoning and research are in [DESIGN_PLAN.md](DESIGN_PLAN.md).

Stack: Astro 7 (static), Tailwind CSS 4, shadcn-style Radix components (Tabs, Accordion) as React islands, lucide icons, Public Sans (OFL, self-hosted).

## Run it

```bash
cd docs/development/landing
npm install
npm run dev        # http://localhost:4321
npm run build      # writes dist/
npm run preview    # serves dist/
```

Node 22.23 or newer.

## Edit content

- Copy, plans, prices, FAQ and the feature list: `src/data/site.ts`
- Page layout: `src/pages/index.astro`
- Colours and fonts: `@theme` in `src/styles/global.css`
- Screenshots: `src/assets/` (copied from `marketing/screenshots`; Astro resizes them to WebP at build time)

## Share image

`public/og.png` (1200×630) is rendered from `scripts/og.html`. After changing it, run `npm run og`. It uses the Playwright installed at the Fieldio repo root.

## Deploy to Netlify

1. New site from Git, pick this repository and branch.
2. Base directory: `docs/development/landing`. Build command and publish directory come from `netlify.toml`.
3. Netlify sets `URL` at build time, so Open Graph tags point at the live site. If you add a custom domain, redeploy once.
4. Test the share card with Facebook's Sharing Debugger after the first deploy.
