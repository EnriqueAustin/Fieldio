import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { SiteFooter } from "@/components/site/footer";
import { SiteHeader } from "@/components/site/header";
import { SITE_URL } from "@/lib/site/seo";
import "./site.css";

const publicSans = localFont({ src: "./fonts/public-sans-var.woff2", weight: "100 900", variable: "--font-site" });

export const metadata: Metadata = {
    metadataBase: new URL(SITE_URL),
    applicationName: "Fieldio",
    icons: {
        icon: [{ url: "/icons/favicon-32.png", sizes: "32x32", type: "image/png" }],
        apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
    },
    formatDetection: { telephone: false },
};

export const viewport: Viewport = { themeColor: "#0f172a", width: "device-width", initialScale: 1 };

// Runs before the page paints. iPhones keep the address an app icon was added with, so an
// installed app can still open "/": it goes on to the app. Signed-in visitors get "Open Fieldio".
const headScript = `(function(){var d=document.documentElement;
if(location.pathname==="/"&&(navigator.standalone===true||matchMedia("(display-mode: standalone),(display-mode: minimal-ui)").matches)){d.style.visibility="hidden";location.replace("/home"+location.search);return}
try{if(JSON.parse(localStorage.getItem("auth-storage")).state.user)d.setAttribute("data-signed-in","")}catch(e){}})()`;

export default function SiteLayout({ children }: { children: React.ReactNode }) {
    return (
        <html lang="en-ZA" className={`${publicSans.variable} group/root`} suppressHydrationWarning>
            <head>
                <script dangerouslySetInnerHTML={{ __html: headScript }} />
            </head>
            <body className="flex min-h-svh flex-col">
                <a
                    href="#main"
                    className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-white focus:px-4 focus:py-2"
                >
                    Skip to content
                </a>
                <SiteHeader />
                <main id="main" className="grow">
                    {children}
                </main>
                <SiteFooter />
            </body>
        </html>
    );
}
