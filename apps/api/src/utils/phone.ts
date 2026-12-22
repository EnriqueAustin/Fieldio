/** SA national significant number (9 digits, no leading 0 or +27), or null if not an SA number. */
const saNationalNumber = (raw: string): string | null => {
  const digits = raw.replace(/[^\d+]/g, "");
  if (digits.startsWith("+27")) return digits.slice(3);
  if (digits.startsWith("0027")) return digits.slice(4);
  if (digits.startsWith("27") && digits.length === 11) return digits.slice(2);
  if (digits.startsWith("0") && digits.length === 10) return digits.slice(1);
  return null;
};

/**
 * False only for numbers we know cannot take an SMS: SA geographic landlines
 * (010-059) and 086x shared-cost/fax numbers. Foreign or unparseable numbers
 * are given the benefit of the doubt.
 */
export const canReceiveSms = (raw: string | null | undefined): boolean => {
  if (!raw) return false;
  const national = saNationalNumber(raw);
  if (!national || national.length !== 9) return true;
  if (/^[1-5]/.test(national)) return false;
  if (national.startsWith("86")) return false;
  return true;
};
