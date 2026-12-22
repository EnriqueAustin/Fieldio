import { prisma } from '@fieldio/database';
import { z } from 'zod';
import { sealSecret } from '../../utils/secret-box';
import { type CompanySettings, companySettingsSchema, mergeCompanySettings, normalizeCompanySettings } from './company-settings';
import { StatusCodes } from 'http-status-codes';
import { AppError } from '../../middleware/error';

const updateCompanySchema = z.object({
    name: z.string().min(2).optional(),
    settings: companySettingsSchema.partial().optional(),
});

const LOGO_MAX_BYTES = 250 * 1024;

/** A logo must be a small base64 PNG or JPEG (PDFKit renders both). */
function assertValidLogo(value: string | null | undefined) {
    if (value == null || value === '') return;
    const m = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
    if (!m) throw new AppError('Logo must be a PNG or JPEG image', StatusCodes.BAD_REQUEST);
    const bytes = Math.floor((m[2].length * 3) / 4);
    if (bytes > LOGO_MAX_BYTES) throw new AppError('Logo is too large (max 250 KB)', StatusCodes.BAD_REQUEST);
}

/** Merges settings with the PayFast secrets encrypted; a blank secret keeps the saved one. */
function withSealedPayFast(current: unknown, next: Partial<CompanySettings>): CompanySettings {
    const saved = normalizeCompanySettings(current).billing.payFast;
    const merged = mergeCompanySettings(current, next);
    const { payFast } = merged.billing;
    for (const field of ['merchantKey', 'passphrase'] as const) {
        const value = payFast[field]?.trim() || saved[field];
        payFast[field] = value ? sealSecret(value) : null;
    }
    return merged;
}

type CompanyView = NonNullable<Awaited<ReturnType<typeof companyService.getOne>>>;

/**
 * Shapes GET /company/me per role. Technicians get identity, contact, regional
 * and the field-console flags only: no billing, payment keys, bank details or
 * commission. PayFast secrets are write-only: nobody gets them back, only whether
 * they are saved.
 */
export function companyViewForRole(company: CompanyView, role?: string) {
    const { settings } = company;
    if (role === 'TECHNICIAN') {
        return {
            id: company.id,
            name: company.name,
            settings: {
                regional: settings.regional,
                contact: settings.contact,
                fieldQuoting: settings.fieldQuoting,
            },
        };
    }
    const { payFast } = settings.billing;
    return {
        ...company,
        settings: {
            ...settings,
            billing: {
                ...settings.billing,
                payFast: {
                    ...payFast,
                    merchantKey: null,
                    passphrase: null,
                    merchantKeySaved: Boolean(payFast.merchantKey),
                    passphraseSaved: Boolean(payFast.passphrase),
                },
            },
        },
    };
}

export const companyService = {
    getOne: async (companyId: string) => {
        const company = await prisma.company.findUnique({
            where: { id: companyId },
        });
        if (!company) return null;

        return {
            ...company,
            settings: normalizeCompanySettings(company.settings),
        };
    },

    update: async (companyId: string, input: z.infer<typeof updateCompanySchema>) => {
        const parsed = updateCompanySchema.parse(input);
        assertValidLogo(parsed.settings?.branding?.logoDataUrl);
        const current = await prisma.company.findUnique({
            where: { id: companyId },
            select: { settings: true },
        });

        const before = normalizeCompanySettings(current?.settings);
        const vatNumber = parsed.settings?.billing?.taxNumber?.trim();
        const market = parsed.settings?.regional?.homeMarket ?? before.regional.homeMarket;
        if (vatNumber && market === 'ZA' && vatNumber !== before.billing.taxNumber && !/^4\d{9}$/.test(vatNumber)) {
            throw new AppError('A VAT number is 10 digits and starts with 4. Leave it empty if you are not registered.', StatusCodes.BAD_REQUEST);
        }

        const updated = await prisma.company.update({
            where: { id: companyId },
            data: {
                ...(parsed.name ? { name: parsed.name } : {}),
                ...(parsed.settings
                    ? { settings: withSealedPayFast(current?.settings, parsed.settings) as any }
                    : {}),
            },
        });
        return { ...updated, settings: normalizeCompanySettings(updated.settings) };
    },

    upsertXeroConnection: async (
        companyId: string,
        input: { tenantId: string; tenantName?: string; enabled?: boolean }
    ) => {
        const tenantId = z.string().min(1).parse(input.tenantId);
        const connection = await prisma.xeroConnection.upsert({
            where: {
                companyId_tenantId: {
                    companyId,
                    tenantId,
                },
            },
            create: {
                companyId,
                tenantId,
                tenantName: input.tenantName,
                status: input.enabled === false ? 'DISCONNECTED' : 'CONNECTED',
            },
            update: {
                tenantName: input.tenantName,
                status: input.enabled === false ? 'DISCONNECTED' : 'CONNECTED',
            },
        });

        const current = await prisma.company.findUnique({
            where: { id: companyId },
            select: { settings: true },
        });
        await prisma.company.update({
            where: { id: companyId },
            data: {
                settings: mergeCompanySettings(current?.settings, {
                    integrations: {
                        xero: {
                            enabled: input.enabled !== false,
                            tenantId,
                            tenantName: input.tenantName,
                            syncContacts: true,
                            syncInvoices: true,
                        },
                    },
                } as any) as any,
            },
        });

        return connection;
    },

    getXeroConnections: async (companyId: string) => {
        return prisma.xeroConnection.findMany({
            where: { companyId },
            orderBy: { updatedAt: 'desc' },
        });
    },
};
