export function Logo({ dark = false }: { dark?: boolean }) {
    return (
        <span className="inline-flex items-center gap-2.5">
            <span className="grid size-9 place-items-center rounded-xl bg-gradient-to-br from-[#3b82f6] to-[#4f46e5]" aria-hidden="true">
                <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z" />
                </svg>
            </span>
            <span className={`text-xl font-bold tracking-tight ${dark ? "text-white" : "text-ink"}`}>Fieldio</span>
        </span>
    );
}
