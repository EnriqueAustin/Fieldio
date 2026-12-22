import type PDFDocument from 'pdfkit';
import { drawLogo, logoBuffer } from '../../utils/pdf-logo';

export const PAGE_LEFT = 50;
export const PAGE_RIGHT = 545;

interface LetterheadOptions {
    settings: any;
    supplierName: string;
    supplierAddress: string | null;
    supplierReg?: string | null;
    // Printed only when the supplier is VAT registered.
    vatNumber?: string | null;
    title: string;
    // Right-hand meta lines under the title (number, dates).
    meta: string[];
}

/**
 * Supplier block on the left, document title and meta on the right. Returns the
 * y of the rule under the header, below whichever column is taller, so the
 * content that follows can never overprint the header.
 */
export function drawLetterhead(doc: InstanceType<typeof PDFDocument>, o: LetterheadOptions): number {
    const contact = o.settings.contact ?? {};
    const logoH = drawLogo(doc, logoBuffer(o.settings), PAGE_LEFT, 40);

    doc.fontSize(20).fillColor('#0f172a').text(o.supplierName, PAGE_LEFT, logoH ? 40 + logoH + 6 : 50, { width: 230 });
    doc.moveDown(0.2);
    doc.fontSize(9).fillColor('#64748b');
    if (o.supplierAddress) doc.text(o.supplierAddress, { width: 230 });
    if (o.supplierReg) doc.text(`Reg no: ${o.supplierReg}`);
    if (o.vatNumber) doc.text(`VAT no: ${o.vatNumber}`);
    if (contact.phone) doc.text(String(contact.phone));
    if (contact.email) doc.text(String(contact.email));
    if (contact.website) doc.text(String(contact.website));
    const leftBottom = doc.y;

    doc.fontSize(22).fillColor('#0f172a').text(o.title, 300, 50, { width: 245, align: 'right' });
    doc.fontSize(10).fillColor('#475569');
    let metaY = 82;
    for (const line of o.meta) {
        doc.text(line, 300, metaY, { width: 245, align: 'right' });
        metaY = doc.y;
    }

    const ruleY = Math.max(leftBottom, metaY, 150) + 10;
    doc.moveTo(PAGE_LEFT, ruleY).lineTo(PAGE_RIGHT, ruleY).strokeColor('#e2e8f0').stroke();
    return ruleY;
}
