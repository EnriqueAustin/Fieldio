/** Public list prices, per user per month, excluding VAT. Check both pages again before changing CHECKED. */
export const CHECKED = "28 December 2026";

export const rivals = {
    servcraft: { name: "ServCraft", perUser: 349, source: "https://www.servcraft.co.za/pricing" },
    tradify: { name: "Tradify", perUser: 480, source: "https://www.tradifyhq.com/za/pricing" },
} as const;

export const MAX_USERS = 15;

/** The Fieldio plan that covers this many users. */
export function planFor(users: number): { name: string; price: number } {
    if (users <= 1) return { name: "Solo", price: 349 };
    if (users <= 5) return { name: "Team", price: 999 };
    return { name: "Crew", price: 2499 };
}

export const rand = (n: number) => `R${n.toString().replace(/\B(?=(\d{3})+$)/g, ",")}`;
