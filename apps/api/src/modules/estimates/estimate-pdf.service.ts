import PDFDocument from 'pdfkit';
import { prisma } from '@fieldio/database';
import { StatusCodes } from 'http-status-codes';
import { AppError } from '../../middleware/error';
import { quoteRef } from '../../utils/doc-numbers';
import { resolveTimeZone } from '../../utils/timezone';
import { normalizeCompanySettings } from '../company/company-settings';
import { fmtDate, fmtMoney, resolveSupplierAddress } from '../invoices/invoice-pdf.service';
import { drawLetterhead, PAGE_LEFT } from '../invoices/pdf-letterhead';
import { drawLineTable, drawSubtotalRows, drawTotalsRow } from '../invoices/pdf-lines';

const QUOTE_INCLUDE = {
    company: { select: { name: true, settings: true } },
    customer: { select: { name: true, billingAddress: true, vatNumber: true } },
    EstimateOption: {
        select: { name: true, description: true, total: true, accepted: true },
        orderBy: { createdAt: 'asc' as const },
    },
};

/** What the reader has to know before relying on the prices. */
function statusNote(quote: any, date: (d: Date | null) => string): string | null {
    if (quote.status === 'DRAFT') return 'DRAFT: not sent to the customer yet';
    if (quote.status === 'APPROVED') {
        return quote.signerName ? `Accepted by ${quote.signerName} on ${date(quote.signedAt ?? quote.approvedAt)}` : 'Accepted';
    }
    if (quote.status === 'DECLINED') return 'This quote was declined';
    if (quote.status === 'EXPIRED') return 'This quote has expired. Please ask for a new one.';
    return null;
}

function buildQuotePdf(quote: any, settings: any, supplierAddress: string | null): Promise<Buffer> {
    return new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];
        const doc = new PDFDocument({ size: 'A4', margin: 50 });
        doc.on('data', (c) => chunks.push(c as Buffer));
        doc.on('end', () => resolve(Buffer.concat(chunks)));
        doc.on('error', reject);

        const locale = settings.regional?.locale ?? 'en-ZA';
        const tz = resolveTimeZone(settings.regional?.timezone);
        const money = (n: number) => fmtMoney(n, locale, settings.regional?.currency ?? 'ZAR');
        const date = (d: Date | null) => fmtDate(d, tz, locale);
        const taxRate = Number(quote.taxRate ?? 0);

        const ruleY = drawLetterhead(doc, {
            settings,
            supplierName: quote.company?.name ?? '',
            supplierAddress,
            supplierReg: settings.billing?.companyRegistrationNumber || null,
            vatNumber: taxRate > 0 ? settings.billing?.taxNumber || null : null,
            title: 'QUOTE',
            meta: [
                `No: ${quoteRef(quote)}`,
                `Date: ${date(quote.sentAt ?? quote.createdAt)}`,
                ...(quote.validUntil ? [`Valid until: ${date(quote.validUntil)}`] : []),
            ],
        });

        doc.y = ruleY + 12;
        doc.fontSize(9).fillColor('#64748b').text('QUOTE FOR', PAGE_LEFT, doc.y);
        doc.moveDown(0.2);
        doc.fontSize(11).fillColor('#0f172a').text(quote.customer?.name || '—');
        doc.fontSize(10).fillColor('#475569');
        if (quote.customer?.billingAddress) doc.text(String(quote.customer.billingAddress), { width: 300 });
        if (quote.customer?.vatNumber) doc.text(`VAT no: ${quote.customer.vatNumber}`);
        doc.moveDown(1);

        drawLineTable(doc, Array.isArray(quote.items) ? quote.items : [], money);
        if (quote.subtotal != null) {
            drawSubtotalRows(doc, quote, money, taxRate > 0);
            if (taxRate > 0) drawTotalsRow(doc, `${quote.taxLabel || 'VAT'} (${taxRate}%)`, money(Number(quote.tax ?? 0)));
        }
        drawTotalsRow(doc, 'Total', money(Number(quote.total ?? 0)), true);
        if (quote.depositRequired) {
            const share = quote.depositPercent == null ? '' : ` (${Number(quote.depositPercent)}%)`;
            drawTotalsRow(doc, `Deposit requested${share}`, money(Number(quote.depositAmount ?? 0)));
        }

        const options = quote.EstimateOption ?? [];
        if (options.length > 0) {
            doc.moveDown(1);
            doc.fontSize(11).fillColor('#0f172a').text(Number(quote.discountAmount) > 0 ? 'Options we priced (before the discount)' : 'Options we priced', PAGE_LEFT, doc.y);
            doc.moveDown(0.2);
            doc.fontSize(9).fillColor('#475569');
            for (const o of options) {
                const detail = o.description ? ` (${o.description})` : '';
                doc.text(`${o.name}${detail}: ${money(Number(o.total))}${o.accepted ? ', included in this quote' : ''}`, { width: 495 });
            }
        }

        const note = statusNote(quote, date);
        if (note) {
            doc.moveDown(1);
            doc.fontSize(10).fillColor('#0f172a').text(note, PAGE_LEFT, doc.y, { width: 495 });
        }
        doc.end();
    });
}

async function render(where: { id: string; companyId: string; customerId?: string; status?: { not: 'DRAFT' } }) {
    const quote = await prisma.estimate.findFirst({ where, include: QUOTE_INCLUDE });
    if (!quote) throw new AppError('Quote not found', StatusCodes.NOT_FOUND);
    const settings = normalizeCompanySettings((quote as any).company?.settings);
    const buffer = await buildQuotePdf(quote, settings, await resolveSupplierAddress(quote, settings));
    return { buffer, quoteNumber: quoteRef(quote) };
}

export const estimatePdfService = {
    renderById: (id: string, companyId: string) => render({ id, companyId }),
    /** A customer only gets their own quotes, and never one that was not sent. */
    renderForCustomer: (id: string, companyId: string, customerId: string) =>
        render({ id, companyId, customerId, status: { not: 'DRAFT' } }),
};
