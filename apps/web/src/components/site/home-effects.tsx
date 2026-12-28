"use client";

import { useEffect } from "react";

/** Scroll behaviour for the server-rendered home page, so its markup ships no component code. */
export function HomeEffects() {
    useEffect(() => {
        const steps = Array.from(document.querySelectorAll<HTMLElement>("[data-step]"));
        const screens = Array.from(document.querySelectorAll<HTMLElement>("[data-screen]"));
        const desktop = window.matchMedia("(min-width: 1024px)");
        const observers: IntersectionObserver[] = [];

        const activate = (i: number) => {
            steps.forEach((s, j) => s.toggleAttribute("data-active", i === j));
            screens.forEach((img, j) => {
                img.toggleAttribute("data-active", i === j);
                if (i === j) img.removeAttribute("aria-hidden");
                else img.setAttribute("aria-hidden", "true");
            });
        };
        activate(0);

        const journey = new IntersectionObserver(
            (entries) => {
                if (!desktop.matches) return;
                for (const e of entries) if (e.isIntersecting) activate(Number((e.target as HTMLElement).dataset.step));
            },
            { rootMargin: "-45% 0px -45% 0px" },
        );
        steps.forEach((s) => journey.observe(s));
        observers.push(journey);

        if (!window.matchMedia("(min-width: 768px)").matches) {
            document.querySelectorAll("[data-feature-group]").forEach((d) => d.removeAttribute("open"));
        }

        const bar = document.querySelector<HTMLElement>("[data-sticky-cta]");
        const top = document.getElementById("top");
        const end = document.getElementById("start");
        if (bar && top && end) {
            let pastTop = false;
            let atEnd = false;
            const sync = () => {
                const show = pastTop && !atEnd;
                bar.toggleAttribute("data-show", show);
                bar.setAttribute("aria-hidden", String(!show));
                bar.querySelector("a")?.setAttribute("tabindex", show ? "0" : "-1");
            };
            const watchTop = new IntersectionObserver(([e]) => {
                pastTop = !e.isIntersecting;
                sync();
            });
            // Counts everything below the closing section as the end, so the bar never covers the footer.
            const watchEnd = new IntersectionObserver(([e]) => {
                atEnd = e.isIntersecting || e.boundingClientRect.top < 0;
                sync();
            });
            watchTop.observe(top);
            watchEnd.observe(end);
            observers.push(watchTop, watchEnd);
        }

        return () => observers.forEach((o) => o.disconnect());
    }, []);

    return null;
}
