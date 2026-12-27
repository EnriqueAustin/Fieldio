"use client";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@radix-ui/react-tabs";
import { Screenshot } from "./screenshot";

const VIEWS = [
    {
        id: "today",
        label: "Today",
        name: "desktop-dashboard-today",
        caption: "Who is on site, who is on the way, what is unassigned, emergencies, and jobs ready to invoice.",
        alt: "Today board for Ridgeway Plumbing & Gas.",
    },
    {
        id: "dispatch",
        label: "Dispatch",
        name: "desktop-dispatch-board",
        caption: "Drag unscheduled jobs onto a tech's day. Ask for a suggested tech, and tick a box to tell the customer when you move a job.",
        alt: "Dispatch board with technicians in rows and jobs on a timeline.",
    },
    {
        id: "week",
        label: "Week",
        name: "desktop-dispatch-week",
        caption: "See the whole team's week and find free slots before you promise a date.",
        alt: "Week view of the dispatch board.",
    },
    {
        id: "jobs",
        label: "Jobs",
        name: "desktop-jobs-list",
        caption: "Filter by status, tech, date and branch. Act on many jobs at once and export the list.",
        alt: "Jobs list with filters and status badges.",
    },
];

export function OfficeTabs() {
    return (
        <Tabs defaultValue="today" className="flex flex-col gap-6">
            <div className="-mx-5 overflow-x-auto px-5 [scrollbar-width:none] sm:mx-0 sm:px-0">
                <TabsList aria-label="Office screens" className="inline-flex items-center gap-1 rounded-full bg-white/10 p-1">
                    {VIEWS.map((v) => (
                        <TabsTrigger
                            key={v.id}
                            value={v.id}
                            className="inline-flex min-h-11 items-center justify-center whitespace-nowrap rounded-full px-4 text-[0.95rem] font-medium text-white/75 transition-colors hover:text-white focus-visible:outline-white data-[state=active]:bg-white data-[state=active]:text-ink"
                        >
                            {v.label}
                        </TabsTrigger>
                    ))}
                </TabsList>
            </div>
            {VIEWS.map((v) => (
                <TabsContent key={v.id} value={v.id} className="relative flex flex-col gap-5 outline-none data-[state=inactive]:hidden">
                    <p className="max-w-[60ch] text-lg leading-relaxed text-white/80">{v.caption}</p>
                    <div className="overflow-hidden rounded-xl bg-white ring-1 ring-white/10 sm:rounded-2xl">
                        <Screenshot name={v.name} alt={v.alt} sizes="(min-width: 1280px) 1200px, 100vw" className="block h-auto w-full" />
                    </div>
                    <a
                        href={`/site/${v.name}-2400.webp`}
                        target="_blank"
                        rel="noopener"
                        className="inline-flex min-h-11 items-center self-start font-semibold underline decoration-white/50 underline-offset-4 after:absolute after:inset-0 sm:hidden"
                    >
                        Open full size
                    </a>
                </TabsContent>
            ))}
        </Tabs>
    );
}
