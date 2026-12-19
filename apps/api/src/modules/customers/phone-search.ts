import { prisma } from "@fieldio/database";

const MIN_DIGITS = 5;
const MAX_DIGITS = 9;

// Stored phones are free text (0836751241, +27 83 675 1241, 083-675-1241), so
// compare on the national significant digits: drop the 27 / 0 prefix and keep
// the last 9 digits of what the user typed.
export function phoneSearchDigits(term: string): string | null {
  if (!/^[\d\s+().-]+$/.test(term.trim())) return null;
  let digits = term.replace(/\D/g, "");
  if (digits.length < 6) return null;
  if (digits.startsWith("27") && digits.length > 9) digits = digits.slice(2);
  else if (digits.startsWith("0")) digits = digits.slice(1);
  digits = digits.slice(-MAX_DIGITS);
  return digits.length >= MIN_DIGITS ? digits : null;
}

export async function findCustomerIdsByPhone(
  companyId: string,
  term: string,
  limit = 50,
): Promise<string[]> {
  const digits = phoneSearchDigits(term);
  if (!digits) return [];
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM "Customer"
    WHERE "companyId" = ${companyId}
      AND "deletedAt" IS NULL
      AND phone IS NOT NULL
      AND position(${digits} in regexp_replace(phone, '\\D', '', 'g')) > 0
    LIMIT ${limit}`;
  return rows.map((r) => r.id);
}
