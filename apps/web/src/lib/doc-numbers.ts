type Numbered = { id: string; number?: number | null };

const pad = (n: number) => String(n).padStart(5, "0");

/** Q-00012, or the id fragment for a quote numbered before the counter existed. */
export const quoteRef = (quote: Numbered): string =>
  quote.number ? `Q-${pad(quote.number)}` : `#${quote.id.slice(0, 8)}`;

/** J-00012, same fallback as quoteRef. */
export const jobRef = (job: Numbered): string =>
  job.number ? `J-${pad(job.number)}` : `#${job.id.slice(0, 8)}`;
