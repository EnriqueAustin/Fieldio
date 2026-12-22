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

/** +27XXXXXXXXX for a South African mobile/landline, else null (we never text abroad). */
export const toSaE164 = (raw?: string | null): string | null => {
  let d = (raw ?? "").replace(/\D/g, "");
  if (d.startsWith("0027")) d = d.slice(2);
  if (d.startsWith("27") && d.length === 11) return `+${d}`;
  if (d.startsWith("0") && d.length === 10) return `+27${d.slice(1)}`;
  return null;
};

/**
 * One spelling per number, so "082 123 4567" and "+27821234567" are the same
 * login. Null when it isn't a cellphone: the invite goes out on WhatsApp.
 */
export const toLoginPhone = (raw?: string | null): string | null => {
  const compact = (raw ?? "").replace(/[^\d+]/g, "");
  const phone = toSaE164(raw) ?? (/^\+(?!27)[1-9]\d{7,14}$/.test(compact) ? compact : null);
  return phone && canReceiveSms(phone) ? phone : null;
};
