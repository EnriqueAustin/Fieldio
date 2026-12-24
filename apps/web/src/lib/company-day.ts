const wallClockMs = (instant: number, timeZone: string): number => {
    const p = Object.fromEntries(
        new Intl.DateTimeFormat("en-US", {
            timeZone,
            hourCycle: "h23",
            year: "numeric",
            month: "numeric",
            day: "numeric",
            hour: "numeric",
            minute: "numeric",
            second: "numeric",
        })
            .formatToParts(new Date(instant))
            .map((part) => [part.type, Number(part.value)])
    );
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
};

/** The instant the company's current calendar day began, in its own time zone. */
export const startOfCompanyDay = (now: Date, timeZone: string): Date => {
    const wall = new Date(wallClockMs(now.getTime(), timeZone));
    const midnightWall = Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate());
    const offsetAt = (ms: number) => wallClockMs(ms, timeZone) - Math.floor(ms / 1000) * 1000;
    // The second pass settles a day that begins across a daylight-saving change.
    const guess = midnightWall - offsetAt(midnightWall);
    return new Date(midnightWall - offsetAt(guess));
};
