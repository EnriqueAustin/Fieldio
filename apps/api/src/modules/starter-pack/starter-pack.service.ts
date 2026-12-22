import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';
import { prisma } from '@fieldio/database';
import { AppError } from '../../middleware/error';
import { mergeCompanySettings, normalizeCompanySettings } from '../company/company-settings';
import { findLibraryTemplate } from '../digital-forms/coc-library';
import { normalizeTemplateSchema, readTemplateSchema } from '../digital-forms/form-schema';
import {
    isDefaultNotificationTemplate,
    type NotificationEvent,
    type NotificationTemplate,
} from '../notifications/notification-templates';
import { STARTER_PACKS, type StarterPack } from './starter-packs';

const tradeSchema = z.enum(['plumbing', 'electrical']);
const key = (name: string) => name.trim().toLowerCase();

const summarise = (pack: StarterPack, existingJobTypes: Set<string>) => ({
    trade: pack.trade,
    name: pack.name,
    jobTypes: pack.jobTypes.map((t) => ({ name: t.name, requiresCoc: Boolean(t.coc) })),
    priceBookCount: pack.priceBook.length,
    messageCount: Object.keys(pack.messages).length,
    applied: pack.jobTypes.every((t) => existingJobTypes.has(key(t.name))),
});

export const starterPackService = {
    list: async (companyId: string) => {
        const rows = await prisma.jobTemplate.findMany({ where: { companyId }, select: { name: true } });
        const names = new Set(rows.map((r) => key(r.name)));
        return Object.values(STARTER_PACKS).map((pack) => summarise(pack, names));
    },

    /**
     * Adds whatever the company doesn't have yet and never overwrites its own
     * work, so it is safe to run twice or to add the second trade later.
     */
    apply: async (companyId: string, rawTrade: unknown) => {
        const pack = STARTER_PACKS[tradeSchema.parse(rawTrade)];
        const library = findLibraryTemplate(pack.cocLibraryKey);
        if (!library) throw new AppError('Starter pack is incomplete', StatusCodes.INTERNAL_SERVER_ERROR);

        return prisma.$transaction(async (tx) => {
            // Touching the company row first makes a double click wait its turn instead of adding everything twice.
            const company = await tx.company.update({ where: { id: companyId }, data: { updatedAt: new Date() } });

            const haveTypes = new Set(
                (await tx.jobTemplate.findMany({ where: { companyId }, select: { name: true } })).map((t) => key(t.name)),
            );
            const newTypes = pack.jobTypes.filter((t) => !haveTypes.has(key(t.name)));
            const cocTypeIds: string[] = [];
            for (const type of newTypes) {
                const row = await tx.jobTemplate.create({
                    data: {
                        companyId,
                        name: type.name,
                        description: type.description,
                        defaultDurationMin: type.minutes,
                        defaultPriority: type.priority ?? 'MEDIUM',
                        defaultChecklist: type.checklist,
                        defaultLineItems: [],
                    },
                });
                if (type.coc) cocTypeIds.push(row.id);
            }

            // Includes forms the office switched off, so running the pack again doesn't bring one back.
            const forms = await tx.digitalFormTemplate.findMany({ where: { companyId } });
            const existingForm = forms.find((f) => readTemplateSchema(f.schema).libraryKey === pack.cocLibraryKey);
            if (!existingForm) {
                await tx.digitalFormTemplate.create({
                    data: {
                        companyId,
                        name: library.name,
                        description: library.description,
                        schema: normalizeTemplateSchema({
                            ...library.schema,
                            // With no job types listed, a required form would block every job.
                            requiredForCompletion: cocTypeIds.length > 0,
                            requiredForJobTemplateIds: cocTypeIds,
                        }),
                    },
                });
            } else if (cocTypeIds.length > 0) {
                const schema = readTemplateSchema(existingForm.schema);
                const scoped = schema.requiredForJobTemplateIds ?? [];
                const alreadyOnEveryJob = schema.requiredForCompletion && scoped.length === 0;
                if (!alreadyOnEveryJob) {
                    await tx.digitalFormTemplate.update({
                        where: { id: existingForm.id },
                        data: {
                            schema: normalizeTemplateSchema({
                                ...schema,
                                requiredForCompletion: true,
                                requiredForJobTemplateIds: schema.requiredForCompletion ? [...scoped, ...cocTypeIds] : cocTypeIds,
                            }),
                        },
                    });
                }
            }

            const haveItems = new Set(
                (await tx.priceBookItem.findMany({ where: { companyId }, select: { name: true } })).map((i) => key(i.name)),
            );
            const newItems = pack.priceBook.filter((i) => !haveItems.has(key(i.name)));
            if (newItems.length > 0) {
                await tx.priceBookItem.createMany({ data: newItems.map((i) => ({ companyId, ...i })) });
            }

            const { notifications } = normalizeCompanySettings(company.settings);
            const wording = (Object.entries(pack.messages) as [NotificationEvent, NotificationTemplate][]).filter(
                ([event]) => notifications.templates[event].enabled && isDefaultNotificationTemplate(event, notifications.templates[event]),
            );
            if (wording.length > 0) {
                await tx.company.update({
                    where: { id: companyId },
                    data: {
                        settings: mergeCompanySettings(company.settings, {
                            notifications: {
                                ...notifications,
                                templates: { ...notifications.templates, ...Object.fromEntries(wording) },
                            },
                        } as any) as any,
                    },
                });
            }

            return {
                trade: pack.trade,
                jobTypesAdded: newTypes.length,
                cocFormAdded: !existingForm,
                priceItemsAdded: newItems.length,
                messagesUpdated: wording.length,
            };
        }, { timeout: 20_000 });
    },
};
