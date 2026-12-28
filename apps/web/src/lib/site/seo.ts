import type { Metadata } from "next";

function siteOrigin(): string {
    try {
        return new URL(process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000").origin;
    } catch {
        return "http://localhost:3000";
    }
}

/** The website's public address, fixed at build time (NEXT_PUBLIC_SITE_URL). */
export const SITE_URL = siteOrigin();

export const SITE_PAGES = ["/", "/free-quote-maker", "/hourly-rate-calculator", "/privacy", "/terms"];

export function pageMetadata({ title, description, path }: { title: string; description: string; path: string }): Metadata {
    return {
        title,
        description,
        alternates: { canonical: path },
        openGraph: {
            type: "website",
            siteName: "Fieldio",
            locale: "en_ZA",
            url: path,
            title,
            description,
            images: [
                {
                    url: "/site/og.png",
                    width: 1200,
                    height: 630,
                    alt: "Fieldio on a phone: a plumber's next job with Navigate, Waze, Call and WhatsApp buttons.",
                },
            ],
        },
        twitter: { card: "summary_large_image" },
    };
}
