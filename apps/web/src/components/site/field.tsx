import { useId, type HTMLAttributes } from "react";

export const box =
    "flex min-h-13 items-center rounded-xl border border-mute/60 bg-white focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/30";
export const heading = "text-[1.35rem] font-semibold tracking-[-0.01em]";

type FieldProps = {
    label: string;
    value: string;
    onChange: (v: string) => void;
    note?: string;
    warn?: boolean;
    prefix?: string;
    suffix?: string;
    type?: "text" | "tel" | "email" | "date";
    inputMode?: HTMLAttributes<HTMLInputElement>["inputMode"];
    autoComplete?: string;
    maxLength?: number;
    selectOnFocus?: boolean;
};

export function Field({
    label,
    note,
    warn,
    value,
    onChange,
    prefix,
    suffix,
    type = "text",
    inputMode,
    autoComplete = "off",
    maxLength,
    selectOnFocus,
}: FieldProps) {
    const id = useId();
    return (
        <div className="flex min-w-0 flex-col">
            <label htmlFor={id} className="font-semibold">
                {label}
            </label>
            {note && (
                <p id={`${id}-note`} className={`mt-1 text-[0.95rem] leading-snug ${warn ? "font-medium text-copper-deep" : "text-mute"}`}>
                    {note}
                </p>
            )}
            <div className={`${box} mt-2`}>
                {prefix && (
                    <span aria-hidden="true" className="pl-4 text-mute">
                        {prefix}
                    </span>
                )}
                <input
                    id={id}
                    type={type}
                    inputMode={inputMode}
                    autoComplete={autoComplete}
                    maxLength={maxLength}
                    value={value}
                    onChange={(e) => onChange(e.target.value)}
                    onFocus={selectOnFocus ? (e) => e.target.select() : undefined}
                    aria-describedby={note ? `${id}-note` : undefined}
                    className="tabular-nums min-h-13 w-full min-w-0 bg-transparent px-4 text-[1.1rem] outline-none"
                    style={prefix ? { paddingLeft: "0.35rem" } : undefined}
                />
                {suffix && <span className="shrink-0 pr-4 text-mute">{suffix}</span>}
            </div>
        </div>
    );
}
