// In-memory stand-in for the slice of Prisma the auth and users flows touch
// (users, companies, refresh/reset tokens). Relations are resolved on
// `include`, so status changes are visible through `passwordResetToken.user`.

type Row = Record<string, any>;

let seq = 0;

const matches = (row: Row, where: Row = {}): boolean =>
    Object.entries(where).every(([key, cond]) => {
        if (key === 'OR') return cond.some((c: Row) => matches(row, c));
        if (cond === null) return row[key] == null;
        if (typeof cond === 'object' && 'in' in cond) return cond.in.includes(row[key]);
        const range = typeof cond === 'object' && ['lt', 'lte', 'gt', 'gte'].filter((op) => op in cond);
        if (range && range.length > 0) {
            return row[key] != null && range.every((op) =>
                op === 'lt' ? row[key] < cond.lt : op === 'lte' ? row[key] <= cond.lte : op === 'gt' ? row[key] > cond.gt : row[key] >= cond.gte);
        }
        if (typeof cond === 'object' && 'equals' in cond) return JSON.stringify(row[key]) === JSON.stringify(cond.equals);
        return row[key] === cond;
    });

const applyData = (row: Row, data: Row) => {
    for (const [key, value] of Object.entries(data)) {
        const increment = value && typeof value === 'object' && !(value instanceof Date) ? value.increment : undefined;
        row[key] = increment === undefined ? value : (row[key] ?? 0) + increment;
    }
};

export function createAuthFakePrisma() {
    const rows: Record<string, Row[]> = {
        user: [],
        company: [],
        refreshToken: [],
        passwordResetToken: [],
        notificationLog: [],
    };

    const resolve = (name: string, row: Row | undefined, args: Row = {}): Row | null => {
        if (!row) return null;
        if (args.select) {
            return Object.fromEntries(Object.keys(args.select).filter((k) => args.select[k]).map((k) => [k, row[k]]));
        }
        const out = { ...row };
        if (args.include?.company) out.company = rows.company.find((c) => c.id === row.companyId) ?? null;
        if (args.include?.user) out.user = rows.user.find((u) => u.id === row.userId) ?? null;
        return out;
    };

    const table = (name: string) => ({
        findUnique: async (args: Row) => resolve(name, rows[name].find((r) => matches(r, args.where)), args),
        findFirst: async (args: Row = {}) => resolve(name, rows[name].find((r) => matches(r, args.where)), args),
        findMany: async (args: Row = {}) => rows[name].filter((r) => matches(r, args.where)).map((r) => resolve(name, r, args)),
        create: async (args: Row) => {
            const row = { id: `${name}_${++seq}`, createdAt: new Date(), ...args.data };
            rows[name].push(row);
            return resolve(name, row, args);
        },
        update: async (args: Row) => {
            const row = rows[name].find((r) => matches(r, args.where));
            if (!row) throw new Error(`${name} not found`);
            applyData(row, args.data);
            return resolve(name, row, args);
        },
        count: async (args: Row = {}) => rows[name].filter((r) => matches(r, args.where)).length,
        updateMany: async (args: Row) => {
            const hit = rows[name].filter((r) => matches(r, args.where));
            hit.forEach((r) => applyData(r, args.data));
            return { count: hit.length };
        },
        upsert: async (args: Row) => {
            const row = rows[name].find((r) => matches(r, args.where));
            if (row) {
                Object.assign(row, args.update);
                return row;
            }
            const created = { id: `${name}_${++seq}`, createdAt: new Date(), ...args.create };
            rows[name].push(created);
            return created;
        },
    });

    const client: Row = {
        rows,
        user: table('user'),
        company: table('company'),
        refreshToken: table('refreshToken'),
        passwordResetToken: table('passwordResetToken'),
        notificationLog: table('notificationLog'),
        $transaction: async (arg: any) => (typeof arg === 'function' ? arg(client) : Promise.all(arg)),
        $reset: () => {
            for (const key of Object.keys(rows)) rows[key] = [];
        },
    };
    return client;
}
export const authFakePrisma = createAuthFakePrisma();
