import * as React from "react";
import { normalizeNumberText } from "../../lib/number-text";

/**
 * Stands in for <input type="number">, which drops a decimal comma. Handlers and forms get plain
 * dot-decimal text. While someone is typing, the field keeps showing exactly what they typed, so a
 * parent that stores Number(value) can't eat the "," in "725,".
 */
export const NumberInput = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
    ({ value, onChange, onBlur, step, min, max, ...props }, ref) => {
        const [draft, setDraft] = React.useState<string | null>(null);
        const controlled = value !== undefined;
        const typed = draft === null ? null : normalizeNumberText(draft);
        const stillMatches = draft !== null && Number(typed ?? "") === Number(value ?? "");
        const wholeOnly = step === undefined ? false : Number(step) % 1 === 0;

        return (
            <input
                {...props}
                ref={ref}
                type="text"
                inputMode={wholeOnly ? "numeric" : "decimal"}
                autoComplete={props.autoComplete ?? "off"}
                {...(controlled ? { value: stillMatches ? draft! : (value ?? "") } : {})}
                onChange={(e) => {
                    if (!/^-?R?[\d\s\u00A0\u202F.,]*$/i.test(e.target.value)) {
                        if (!controlled) e.target.value = e.target.value.replace(/[^\d.,\s-]/g, "");
                        return;
                    }
                    if (!controlled) {
                        onChange?.(e);
                        return;
                    }
                    setDraft(e.target.value);
                    const next = normalizeNumberText(e.target.value) ?? "";
                    onChange?.({ ...e, target: { name: e.target.name, value: next } } as React.ChangeEvent<HTMLInputElement>);
                }}
                onBlur={(e) => {
                    setDraft(null);
                    if (!controlled) {
                        const next = normalizeNumberText(e.target.value);
                        if (next !== null && next !== e.target.value) {
                            e.target.value = next;
                            onChange?.(e as unknown as React.ChangeEvent<HTMLInputElement>);
                        }
                    }
                    onBlur?.(e);
                }}
            />
        );
    },
);
NumberInput.displayName = "NumberInput";
