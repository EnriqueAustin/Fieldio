import { prisma } from '@fieldio/database';
import { z } from 'zod';
import { companySettingsSchema, mergeCompanySettings, normalizeCompanySettings } from './company-settings';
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

type CompanyView = NonNullable<Awaited<ReturnType<typeof companyService.getOne>>>;

/**
 * Shapes GET /company/me per role. Technicians get identity, contact, regional
 * and the field-console flags only: no billing, payment keys, bank details or
 * commission. Non-admin office roles get everything except the PayFast secrets,
 * which only an ADMIN (the one role that can PATCH settings) needs.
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
    if (role === 'ADMIN') return company;
    return {
        ...company,
        settings: {
            ...settings,
            billing: {
                ...settings.billing,
                payFast: { ...settings.billing.payFast, merchantKey: null, passphrase: null },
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

        return prisma.company.update({
            where: { id: companyId },
            data: {
                ...(parsed.name ? { name: parsed.name } : {}),
                ...(parsed.settings
                    ? { settings: mergeCompanySettings(current?.settings, parsed.settings) as any }
                    : {}),
            },
        });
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
