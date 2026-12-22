const FORMULA_START = /^[=+\-@\t\r]/;
const PLAIN_NUMBER_OR_PHONE = /^[+-]?[\d\s().-]*$/;

/** Stops a spreadsheet running text as a formula, leaving amounts and +27 phone numbers alone. */
export const neutraliseCsvText = (value: string) =>
    FORMULA_START.test(value) && !PLAIN_NUMBER_OR_PHONE.test(value) ? `'${value}` : value;

export const csvText = (value: string | null | undefined) =>
    `"${neutraliseCsvText(String(value ?? '')).replace(/"/g, '""')}"`;
