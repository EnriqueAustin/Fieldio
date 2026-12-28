import { whatsapp } from "@/lib/site/content";

type WhatsAppButtonProps = { className?: string; variant?: "brand" | "light"; tabIndex?: number };

export function WhatsAppButton({ className = "", variant = "brand", tabIndex }: WhatsAppButtonProps) {
    const colours = variant === "brand" ? "bg-brand text-white hover:bg-brand-deep" : "bg-white text-ink hover:bg-brand-wash";
    return (
        <a
            href={whatsapp.href}
            tabIndex={tabIndex}
            target="_blank"
            rel="noopener"
            className={`inline-flex min-h-13 items-center justify-center gap-2.5 rounded-full px-6 text-[1.05rem] font-semibold transition-colors ${colours} ${className}`}
        >
            <svg viewBox="0 0 24 24" className="size-5 shrink-0" aria-hidden="true" fill="currentColor">
                <path d="M12.04 2a9.9 9.9 0 0 0-8.5 14.98L2 22l5.17-1.36A9.9 9.9 0 1 0 12.04 2Zm0 18.1a8.2 8.2 0 0 1-4.18-1.15l-.3-.18-3.07.8.82-2.99-.2-.31a8.2 8.2 0 1 1 6.93 3.83Zm4.5-6.14c-.25-.12-1.46-.72-1.69-.8-.23-.08-.39-.12-.55.12-.17.25-.64.8-.78.97-.14.16-.29.18-.53.06a6.7 6.7 0 0 1-3.34-2.92c-.25-.43.25-.4.72-1.34.08-.16.04-.3-.02-.43-.06-.12-.55-1.33-.76-1.82-.2-.48-.4-.41-.55-.42h-.47a.9.9 0 0 0-.66.31 2.77 2.77 0 0 0-.86 2.06 4.8 4.8 0 0 0 1 2.56 11 11 0 0 0 4.22 3.73c1.57.68 2.19.74 2.98.62.48-.07 1.46-.6 1.67-1.18.2-.58.2-1.08.14-1.18-.06-.1-.22-.17-.47-.29Z" />
            </svg>
            Start free trial on WhatsApp
        </a>
    );
}
