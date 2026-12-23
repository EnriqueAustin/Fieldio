/**
 * What someone typed in a number field, as plain digits with a dot ("1 250,50" → "1250.50").
 * South Africans type a decimal comma, which <input type="number"> silently drops (725,50 → 72550).
 * A comma or dot is a thousands mark only where it can't be a decimal: "1,250.50", "1,250".
 * Returns null when the text isn't a number, or not one yet ("-", "12abc").
 */
export function normalizeNumberText(raw: string): string | null {
    const text = raw.replace(/[\s\u00A0\u202F]/g, "").replace(/^(-?)R/i, "$1");
    if (text === "") return "";
    let plain = text;
    const lastComma = text.lastIndexOf(",");
    const lastDot = text.lastIndexOf(".");
    if (lastComma >= 0 && lastDot >= 0) {
        const decimal = lastComma > lastDot ? "," : ".";
        plain = text.split(decimal === "," ? "." : ",").join("").replace(decimal, ".");
    } else if (/^-?[1-9]\d{0,2}(,\d{3})+$/.test(text)) {
        plain = text.replace(/,/g, "");
    } else {
        plain = text.replace(",", ".");
    }
    if (!/^-?(\d+\.?\d*|\.\d+)$/.test(plain)) return null;
    return plain.replace(/\.$/, "").replace(/^(-?)\./, "$10.");
}
