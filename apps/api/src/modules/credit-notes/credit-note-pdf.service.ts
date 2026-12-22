import PDFDocument from 'pdfkit';
import { prisma } from '@fieldio/database';
import { AppError } from '../../middleware/error';
import { StatusCodes } from 'http-status-codes';
import { normalizeCompanySettings } from '../company/company-settings';
import { supplierChargesVat } from '../invoices/invoices.service';
import { fmtDate, fmtMoney, resolveSupplierAddress } from '../invoices/invoice-pdf.service';
import { drawLetterhead, PAGE_LEFT, PAGE_RIGHT } from '../invoices/pdf-letterhead';
import { resolveTimeZone } from '../../utils/timezone';

const buildCreditNotePdf = (note: any, settings: any, supplierAddress: string | null): Promise<Buffer> =>
    new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];
        const doc = new PDFDocument({ size: 'A4', margin: 50 });
        doc.on('data', (c) => chunks.push(c as Buffer));
        doc.on('end', () => resolve(Buffer.concat(chunks)));
        doc.on('error', reject);

        const currency = settings.regional?.currency ?? 'ZAR';
        const locale = settings.regional?.locale ?? 'en-ZA';
        const tz = resolveTimeZone(settings.regional?.timezone);
        const money = (n: number) => fmtMoney(n, locale, currency);

        const taxNumber = settings.billing?.taxNumber || null;
        const chargesVat = supplierChargesVat(taxNumber);
        const isVoid = note.status === 'VOID';

        const ruleY = drawLetterhead(doc, {
            settings,
            supplierName: settings.contact?.companyName || note.company?.name || '',
            supplierAddress,
            supplierReg: settings.billing?.companyRegistrationNumber || null,
            vatNumber: chargesVat ? taxNumber : null,
            title: chargesVat ? 'Tax Credit Note' : 'Credit Note',
            meta: [
                `No: ${note.number ?? '—'}`,
                `Date: ${fmtDate(note.issuedAt ?? note.createdAt, tz, locale)}`,
                ...(note.invoice?.invoiceNumber ? [`Original invoice: ${note.invoice.invoiceNumber}`] : []),
            ],
        });

        doc.y = ruleY + 12;
        doc.fontSize(9).fillColor('#64748b').text('CREDIT TO', PAGE_LEFT, doc.y);
        doc.moveDown(0.2);
        doc.fontSize(11).fillColor('#0f172a').text(note.customer?.name || '—');
        doc.fontSize(10).fillColor('#475569');
        if (note.customer?.vatNumber) doc.text(`VAT no: ${note.customer.vatNumber}`);
        if (note.reason) {
            doc.moveDown(0.6);
            doc.fontSize(9).fillColor('#64748b').text('REASON');
            doc.fontSize(10).fillColor('#334155').text(String(note.reason), { width: 495 });
        }
        doc.moveDown(1);

        const colX = [PAGE_LEFT, 320, 390, 470];
        const headerY = doc.y;
        doc.fontSize(9).fillColor('#64748b')
            .text('Description', colX[0], headerY)
            .text('Qty', colX[1], headerY, { width: 50, align: 'right' })
            .text('Unit (excl.)', colX[2], headerY, { width: 70, align: 'right' })
            .text('Total', colX[3], headerY, { width: 75, align: 'right' });
        doc.moveDown(0.4);
        doc.moveTo(PAGE_LEFT, doc.y).lineTo(PAGE_RIGHT, doc.y).strokeColor('#e2e8f0').stroke();
        doc.moveDown(0.3);

        const lines = Array.isArray(note.items) ? note.items : [];
        doc.fontSize(10).fillColor('#0f172a');
        for (const li of lines) {
            if (doc.y > 700) doc.addPage();
            const rowY = doc.y;
            doc.fillColor('#0f172a').text(String(li?.name ?? ''), colX[0], rowY, { width: 260 });
            if (li?.description) {
                doc.fontSize(8).fillColor('#94a3b8').text(String(li.description), colX[0], doc.y, { width: 260 });
                doc.fontSize(10).fillColor('#0f172a');
            }
            doc.text(String(Number(li?.quantity ?? 0)), colX[1], rowY, { width: 50, align: 'right' });
            doc.text(money(Number(li?.unitPrice ?? 0)), colX[2], rowY, { width: 70, align: 'right' });
            doc.text(money(Number(li?.total ?? 0)), colX[3], rowY, { width: 75, align: 'right' });
            doc.moveDown(0.6);
        }

        doc.moveDown(0.3);
        doc.moveTo(320, doc.y).lineTo(PAGE_RIGHT, doc.y).strokeColor('#e2e8f0').stroke();
        doc.moveDown(0.4);

        const taxLabel = note.taxLabel || 'VAT';
        const totalsRow = (label: string, value: string, bold = false) => {
            const y = doc.y;
            doc.fontSize(bold ? 12 : 10).fillColor(bold ? '#0f172a' : '#475569');
            doc.text(label, 320, y, { width: 110, align: 'right' });
            doc.text(value, 435, y, { width: 110, align: 'right' });
            doc.moveDown(bold ? 0.6 : 0.4);
        };
        totalsRow('Subtotal', money(Number(note.subtotal ?? 0)));
        totalsRow(`${taxLabel} (${Number(note.taxRate ?? 0)}%)`, money(Number(note.tax ?? 0)));
        totalsRow('Total credit', money(Number(note.total ?? 0)), true);

        if (isVoid) {
            doc.save();
            doc.rotate(-30, { origin: [297, 400] });
            doc.fontSize(120).fillColor('#ef4444').opacity(0.18).text('VOID', 60, 340, { align: 'center', width: 475 });
            doc.restore();
            doc.opacity(1);
        }

        doc.end();
    });

export const creditNotePdfService = {
    render: async (id: string, companyId: string) => {
        const note = await prisma.creditNote.findFirst({
            where: { id, companyId },
            include: {
                company: { select: { name: true, settings: true } },
                customer: true,
                invoice: { select: { invoiceNumber: true } },
            },
        });
        if (!note) throw new AppError('Credit note not found', StatusCodes.NOT_FOUND);
        const settings = normalizeCompanySettings((note as any).company?.settings);
        const buffer = await buildCreditNotePdf(note, settings, await resolveSupplierAddress({ companyId }, settings));
        return { buffer, number: note.number || note.id, customerEmail: (note as any).customer?.email ?? null, customerName: (note as any).customer?.name ?? '' };
    },
};
