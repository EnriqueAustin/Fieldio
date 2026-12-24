const FIELD_CUSTOMER_KEYS = ['id', 'name', 'phone', 'email', 'contactPerson', 'customerType'] as const;

const isPlain = (v: unknown): v is Record<string, unknown> => {
    if (!v || typeof v !== 'object') return false;
    const proto = Object.getPrototypeOf(v);
    return proto === Object.prototype || proto === null;
};

/** Contact details only: the rest of a customer record is for the office. */
export const fieldCustomer = <T>(customer: T): T => {
    if (!isPlain(customer)) return customer;
    return Object.fromEntries(
        FIELD_CUSTOMER_KEYS.filter((k) => k in customer).map((k) => [k, customer[k]]),
    ) as T;
};

/** Deep copy with every nested `customer` cut down by `fieldCustomer`. */
export const forField = <T>(data: T, depth = 0): T => {
    if (depth > 8) return data;
    if (Array.isArray(data)) return data.map((d) => forField(d, depth + 1)) as T;
    if (!isPlain(data)) return data;
    return Object.fromEntries(
        Object.entries(data)
            .filter(([key]) => key !== 'summaryPdfUrl')
            .map(([key, value]) => [key, key === 'customer' ? fieldCustomer(value) : forField(value, depth + 1)]),
    ) as T;
};
