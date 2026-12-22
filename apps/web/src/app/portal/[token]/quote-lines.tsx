import { rand } from "./portal-shared";

export interface QuoteLine {
    name?: string;
    description?: string | null;
    quantity?: number | string;
    unitPrice?: number | string;
    total?: number | string;
}

/** Stacked rows rather than columns, so long names and 4-digit amounts never collide on a phone. */
export function QuoteLines({ items }: { items: QuoteLine[] }) {
    return (
        <ul className="divide-y divide-border">
            {items.map((line, i) => {
                const qty = Number(line.quantity ?? 1);
                const unit = Number(line.unitPrice ?? 0);
                const total = line.total != null ? Number(line.total) : qty * unit;
                return (
                    <li key={i} className="flex items-start justify-between gap-3 py-2.5">
                        <div className="min-w-0">
                            <p className="text-sm font-medium break-words">{line.name || "Item"}</p>
                            {line.description && <p className="text-xs text-muted-foreground break-words">{line.description}</p>}
                            <p className="text-xs text-muted-foreground tabular-nums">{qty} × {rand(unit)}</p>
                        </div>
                        <span className="shrink-0 text-sm font-medium tabular-nums">{rand(total)}</span>
                    </li>
                );
            })}
        </ul>
    );
}
