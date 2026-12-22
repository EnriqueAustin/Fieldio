type Numbered = { id: string; number?: number | null };

const pad = (n: number) => String(n).padStart(5, "0");

/** Human quote reference (Q-00012); rows numbered before the counter existed fall back to the id. */
export const quoteRef = (quote: Numbered): string =>
  quote.number ? `Q-${pad(quote.number)}` : `#${quote.id.slice(0, 8)}`;

/** Human job reference (J-00012), same fallback as quoteRef. */
export const jobRef = (job: Numbered): string =>
  job.number ? `J-${pad(job.number)}` : `#${job.id.slice(0, 8)}`;
