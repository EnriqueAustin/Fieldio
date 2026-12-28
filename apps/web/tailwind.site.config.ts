import type { Config } from "tailwindcss";

// The public website's own small stylesheet. The app's is tailwind.config.ts.
export default {
    content: ["./src/app/*site*/**/*.tsx", "./src/components/site/**/*.tsx"],
    theme: {
        extend: {
            fontFamily: { sans: ["var(--font-site)", "ui-sans-serif", "system-ui", "sans-serif"] },
            colors: {
                ink: { DEFAULT: "#0f172a", soft: "#334155" },
                mute: "#5b6577",
                paper: "#f7f8fa",
                line: "#e3e6ec",
                brand: { DEFAULT: "#3a58f2", deep: "#2a43c9", wash: "#eef1fe" },
                copper: { DEFAULT: "#c4703a", deep: "#9a5526", wash: "#fbf1ea" },
            },
            borderRadius: { frame: "2.4rem", "frame-inner": "1.8rem" },
            spacing: { 13: "3.25rem" },
        },
    },
} satisfies Config;
