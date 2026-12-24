import { personName } from '../../utils/person-name';
import PDFDocument from 'pdfkit';
import { prisma } from '@fieldio/database';
import { storageService, isStorageConfigured } from '../../services/storage.service';
import { emailService } from '../../services/notifications/email.service';
import { smsService } from '../../services/notifications/sms.service';
import { whatsappService } from '../../services/notifications/whatsapp.service';
import { logger } from '../../utils/logger';
import { normalizeCompanySettings } from '../company/company-settings';
import { portalService } from '../portal/portal.service';
import { drawLogo, logoBuffer } from '../../utils/pdf-logo';
import { round2, supplierChargesVat } from '../invoices/invoices.service';
import { applyDiscount, discountText } from '../discounts/discount';
import { PUBLIC_USER_SELECT } from '../../utils/publicSelects';
import { formatDateTimeInTimeZone, resolveTimeZone } from '../../utils/timezone';
import {
    buildCertificateAttachments,
    getJobCertificates,
    withPublicLinks,
    markCertificatesSent,
    type JobCertificateSummary,
} from '../digital-forms/coc-delivery.service';

const fmtCurrency = (n: number, currency: string) =>
    new Intl.NumberFormat('en-ZA', { style: 'currency', currency, currencyDisplay: 'narrowSymbol' })
        .format(Number(n)).replace(/[\u00a0\u202f]/g, ' ');

const fmtDate = (d: Date | null | undefined, tz: string) =>
    d ? formatDateTimeInTimeZone(d, tz) : '—';

// Office-only scope notes copied from the quote ("per quote", "CoC required") are
// not for the customer; drop those fragments from the printed description.
const customerFacingDescription = (text: string): string =>
    text
        .split(/(?<=[.!?])\s+/)
        .filter((sentence) => !/\bCoC required\b/i.test(sentence))
        .join(' ')
        .replace(/\s+per quote\b/gi, '')
        .trim();

const generateBuffer = async (
    job: any,
    company: any,
    settings: any,
    certificates: JobCertificateSummary[] = [],
): Promise<Buffer> => {
    return new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];
        const doc = new PDFDocument({ size: 'A4', margin: 50 });
        doc.on('data', (c) => chunks.push(c as Buffer));
        doc.on('end', () => resolve(Buffer.concat(chunks)));
        doc.on('error', reject);

        const currency = settings.regional?.currency ?? 'USD';
        // Customer document: render times in the company's zone, not the server's.
        const tz = resolveTimeZone(settings.regional?.timezone);

        // Header: logo (when set), then the company name.
        const logoH = drawLogo(doc, logoBuffer(settings), 50, 45);
        if (logoH) doc.y = 45 + logoH + 6;
        doc.fontSize(20).fillColor('#0f172a').text(company.name, 50, doc.y, { align: 'left' });
        doc.moveDown(0.2);
        doc.fontSize(10).fillColor('#64748b').text('Job Completion Summary', { align: 'left' });
        doc.moveDown(0.6);

        doc.moveTo(50, doc.y).lineTo(545, doc.y).strokeColor('#e2e8f0').stroke();
        doc.moveDown(0.6);

        // Customer + job
        doc.fillColor('#0f172a').fontSize(14).text(job.title);
        doc.moveDown(0.2);
        doc.fontSize(10).fillColor('#475569')
            .text(`${job.customer.name}`)
            .text(`${job.property.addressLine1}${job.property.addressLine2 ? ', ' + job.property.addressLine2 : ''}, ${job.property.city}`);
        doc.moveDown(0.6);

        // Service window
        doc.fontSize(10).fillColor('#0f172a')
            .text(`Arrived: ${fmtDate(job.actualStart, tz)}`)
            .text(`Completed: ${fmtDate(job.actualEnd, tz)}`);
        if (job.tech) {
            const techName = personName(job.tech);
            doc.text(`Technician: ${techName}`);
        }
        doc.moveDown(0.8);

        // Work performed
        const workDescription = job.description ? customerFacingDescription(String(job.description)) : '';
        if (workDescription) {
            doc.fontSize(12).fillColor('#0f172a').text('Work performed', { underline: false });
            doc.moveDown(0.2);
            doc.fontSize(10).fillColor('#334155').text(workDescription, { width: 495 });
            doc.moveDown(0.6);
        }

        // Checklist
        if (job.checklist?.length > 0) {
            doc.fontSize(12).fillColor('#0f172a').text('Checklist');
            doc.moveDown(0.2);
            doc.fontSize(10).fillColor('#334155');
            for (const c of job.checklist) {
                doc.text(`${c.isCompleted ? '☑' : '☐'}  ${c.label}`);
            }
            doc.moveDown(0.6);
        }

        // Line items
        if (job.lineItems?.length > 0) {
            doc.fontSize(12).fillColor('#0f172a').text('Items & labor');
            doc.moveDown(0.3);
            const tableY = doc.y;
            const colX = [50, 280, 360, 430, 495];
            doc.fontSize(9).fillColor('#64748b')
                .text('Description', colX[0], tableY)
                .text('Qty', colX[1], tableY)
                .text('Unit', colX[2], tableY)
                .text('Total', colX[3], tableY, { width: 65, align: 'right' });
            doc.moveDown(0.4);
            doc.moveTo(50, doc.y).lineTo(545, doc.y).strokeColor('#e2e8f0').stroke();
            doc.moveDown(0.3);
            doc.fontSize(10).fillColor('#0f172a');
            let subtotal = 0;
            for (const li of job.lineItems) {
                const rowY = doc.y;
                const total = Number(li.total);
                subtotal += total;
                doc.text(li.name, colX[0], rowY, { width: 220 });
                doc.text(String(li.quantity), colX[1], rowY);
                doc.text(fmtCurrency(Number(li.unitPrice), currency), colX[2], rowY);
                doc.text(fmtCurrency(total, currency), colX[3], rowY, { width: 65, align: 'right' });
                doc.moveDown(0.5);
            }
            doc.moveDown(0.3);
            const taxRate = supplierChargesVat(settings.billing?.taxNumber) ? Number(settings.billing?.taxRate ?? 0) : 0;
            const discount = applyDiscount(round2(subtotal), job.discount);
            const tax = round2((discount.subtotal * taxRate) / 100);
            const summaryRow = (label: string, value: string, bold = false) => {
                const y = doc.y;
                doc.fontSize(bold ? 11 : 10).fillColor(bold ? '#0f172a' : '#475569');
                doc.text(label, 50, y, { width: 380, align: 'right' });
                const labelBottom = doc.y;
                doc.text(value, 435, y, { width: 110, align: 'right' });
                doc.y = Math.max(labelBottom, doc.y);
                doc.moveDown(0.3);
            };
            summaryRow('Subtotal', fmtCurrency(subtotal, currency));
            if (discount.discountAmount > 0) summaryRow(discountText(discount), `-${fmtCurrency(discount.discountAmount, currency)}`);
            if (taxRate > 0) summaryRow(`${settings.billing?.taxLabel || 'VAT'} (${taxRate}%)`, fmtCurrency(tax, currency));
            summaryRow('Total', fmtCurrency(round2(discount.subtotal + tax), currency), true);
            doc.moveDown(0.4);
        }

        // Photos (thumbnails — embed first 4)
        if (job.photos?.length > 0) {
            doc.fontSize(12).fillColor('#0f172a').text('Photos');
            doc.moveDown(0.4);
            const thumbs = job.photos.slice(0, 4);
            doc.fontSize(9).fillColor('#64748b')
                .text(`${job.photos.length} photo${job.photos.length === 1 ? '' : 's'} captured on site. View full set in the customer portal.`);
            doc.moveDown(0.6);
        }

        // Certificates of Compliance / compliance records issued on this job. Each
        // is its own PDF; the summary lists them and the message links them.
        if (certificates.length > 0) {
            doc.fontSize(12).fillColor('#0f172a').text('Certificates & compliance records');
            doc.moveDown(0.3);
            for (const c of certificates) {
                doc.fontSize(10).fillColor('#0f172a').text(c.title, { width: 495 });
                doc.fontSize(9).fillColor('#475569').text(
                    [
                        c.certificateNumber ? `Certificate no. ${c.certificateNumber}` : null,
                        `Issued by ${c.issuedBy}`,
                        fmtDate(c.issuedAt, tz),
                    ].filter(Boolean).join(' · '),
                    { width: 495 },
                );
                doc.moveDown(0.3);
            }
            doc.fontSize(8).fillColor('#64748b')
                .text('Each certificate is sent to you as a separate document.', { width: 495 });
            doc.moveDown(0.6);
        }

        // Signature
        if (job.signatures?.length > 0) {
            doc.fontSize(12).fillColor('#0f172a').text('Customer sign-off');
            doc.moveDown(0.2);
            const sig = job.signatures[0];
            doc.fontSize(10).fillColor('#334155').text(`Signed by: ${sig.signerName}`);
            doc.text(`At: ${fmtDate(sig.signedAt, tz)}`);
        }

        doc.moveDown(2);
        doc.fontSize(8).fillColor('#94a3b8')
            .text(`Generated ${formatDateTimeInTimeZone(new Date(), tz)} · ${company.name}`, 50, 770, { align: 'center', width: 495 });

        doc.end();
    });
};

export const jobSummaryService = {
    /** Build & store a leave-behind PDF and (optionally) email / WhatsApp it to the customer. */
    generateAndSend: async (jobId: string, companyId: string, opts: { email?: boolean; whatsapp?: boolean } = {}) => {
        const job = await prisma.job.findFirst({
            where: { id: jobId, companyId },
            include: {
                customer: true,
                property: true,
                tech: { select: PUBLIC_USER_SELECT },
                checklist: true,
                lineItems: true,
                discount: true,
                photos: { orderBy: { createdAt: 'asc' } },
                signatures: { orderBy: { signedAt: 'desc' } },
            },
        });
        if (!job) throw new Error('Job not found');

        const company = await prisma.company.findUnique({ where: { id: companyId } });
        if (!company) throw new Error('Company not found');
        const settings = normalizeCompanySettings(company.settings);

        // Certificates are best-effort here: a problem with one must not stop the summary.
        const certificates = await getJobCertificates(jobId, companyId).catch((err: Error) => {
            logger.warn({ jobId, err: err.message }, 'Could not load job certificates for summary');
            return [] as JobCertificateSummary[];
        });
        // Public links are minted only when the summary actually goes to the customer.
        const willSend = Boolean((opts.email && job.customer.email) || (opts.whatsapp && job.customer.phone));
        const linked =
            willSend && certificates.length
                ? await withPublicLinks(certificates).catch((err: Error) => {
                      logger.warn({ jobId, err: err.message }, 'Could not create certificate links for summary');
                      return [];
                  })
                : [];
        const certificateLines = linked.length
            ? `\n\nYour certificates:\n${linked
                  .map((c) => `- ${c.title}${c.certificateNumber ? ` (no. ${c.certificateNumber})` : ''}: ${c.publicUrl}`)
                  .join('\n')}`
            : '';
        const sentChannels: string[] = [];

        const buffer = await generateBuffer(job, company, settings, certificates);

        let pdfUrl: string | null = null;
        if (isStorageConfigured()) {
            const result = await storageService.uploadBuffer({
                companyId,
                folder: `jobs/${jobId}/summary`,
                fileName: `summary-${jobId.slice(0, 8)}.pdf`,
                buffer,
                contentType: 'application/pdf',
            });
            pdfUrl = result.url;
        } else {
            logger.info({ jobId, bytes: buffer.length }, 'Storage not configured — PDF generated but not uploaded');
        }

        // The portal link is short and signs the PDF afresh on every visit; a storage link is long and dies.
        const customerLink =
            willSend && pdfUrl
                ? await portalService.generatePortalLink(job.customerId, companyId).then((l) => l.url).catch((err: Error) => {
                      logger.warn({ jobId, err: err.message }, 'Could not create portal link for summary');
                      return null;
                  })
                : null;

        if (pdfUrl) await prisma.job.update({ where: { id: jobId }, data: { summaryPdfUrl: pdfUrl } });

        if (opts.email && job.customer.email && !job.customer.emailOptOutAt) {
            try {
                const body = customerLink
                    ? `Hi ${job.customer.name},\n\nThanks for choosing ${company.name}. Your service summary is ready:\n${customerLink}\n\nIf anything looks off, please reply to this email.`
                    : `Hi ${job.customer.name},\n\nThanks for choosing ${company.name}. Your service summary has been generated and is available in your customer portal.\n\nIf anything looks off, please reply to this email.`;
                // Attach the certificate PDFs when they fit the size budget; the
                // links in the body cover the customer either way.
                const attachments = certificates.length
                    ? await buildCertificateAttachments(certificates.map((c) => c.id), companyId)
                    : null;
                const sent = attachments?.length
                    ? await emailService.sendRawWithAttachments(
                          job.customer.email,
                          `Your service summary — ${job.title}`,
                          `${body}${certificateLines}\n\nYour certificates are attached.`,
                          attachments,
                          companyId,
                      )
                    : await emailService.sendRaw(
                          job.customer.email,
                          `Your service summary — ${job.title}`,
                          body + certificateLines,
                          companyId,
                      );
                if (sent?.ok) sentChannels.push('email');
            } catch (err: any) {
                logger.warn({ jobId, err: err.message }, 'Summary email failed');
            }
        }

        // Completion already sends its own SMS, so the summary only adds a phone message where WhatsApp is on.
        const whatsappOn = settings.integrations.whatsapp.enabled && whatsappService.isConfigured();
        if (opts.whatsapp && job.customer.phone && (whatsappOn || sentChannels.length === 0)) {
            try {
                const body = customerLink
                    ? `Hi ${job.customer.name}, thanks for choosing ${company.name}. Your service summary for "${job.title}" is ready:\n${customerLink}`
                    : `Hi ${job.customer.name}, thanks for choosing ${company.name}. Your service summary for "${job.title}" is ready in your customer portal.${certificateLines}`;
                const sent: { ok: boolean; channel?: string } = whatsappOn
                    ? await whatsappService.sendUpdate(job.customer.phone, { companyName: company.name, body, companyId, template: 'job_summary' })
                    : { ...(await smsService.sendText(job.customer.phone, body, companyId, 'job_summary')), channel: 'SMS' };
                if (sent.ok) sentChannels.push(sent.channel === 'SMS' ? 'sms' : 'whatsapp');
            } catch (err: any) {
                logger.warn({ jobId, err: err.message }, 'Summary WhatsApp failed');
            }
        }

        if (sentChannels.length > 0) {
            await prisma.job.update({ where: { id: jobId }, data: { summaryEmailedAt: new Date() } });
        }
        if (certificates.length > 0 && sentChannels.length > 0) {
            await markCertificatesSent(certificates.map((c) => c.id), sentChannels).catch((err: Error) =>
                logger.warn({ jobId, err: err.message }, 'Could not record certificate delivery'),
            );
        }

        return { pdfUrl: pdfUrl ? await storageService.signedReadUrl(pdfUrl, companyId) : null, bytes: buffer.length, sent: sentChannels.length > 0 };
    },
};
