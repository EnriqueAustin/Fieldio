import type { MetadataRoute } from "next";
import { SITE_PAGES, SITE_URL } from "@/lib/site/seo";

export default function sitemap(): MetadataRoute.Sitemap {
    return SITE_PAGES.map((path) => ({ url: new URL(path, SITE_URL).href }));
}
