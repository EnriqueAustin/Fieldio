import type PDFDocument from 'pdfkit';
import { PAGE_LEFT, PAGE_RIGHT } from './pdf-letterhead';

type Doc = InstanceType<typeof PDFDocument>;

const COL_X = [PAGE_LEFT, 320, 390, 470];
const PAGE_BOTTOM = 770;

/** A row's columns share one y, so a row that would not fit has to move to the next page whole. */
function keepTogether(doc: Doc, height: number) {
    if (doc.y + height > PAGE_BOTTOM) doc.addPage();
}

export function drawLineTable(doc: Doc, lines: any[], money: (n: number) => string) {
    const headerY = doc.y;
    doc.fontSize(9).fillColor('#64748b')
        .text('Description', COL_X[0], headerY)
        .text('Qty', COL_X[1], headerY, { width: 50, align: 'right' })
        .text('Unit (excl.)', COL_X[2], headerY, { width: 70, align: 'right' })
        .text('Total', COL_X[3], headerY, { width: 75, align: 'right' });
    doc.moveDown(0.4);
    doc.moveTo(PAGE_LEFT, doc.y).lineTo(PAGE_RIGHT, doc.y).strokeColor('#e2e8f0').stroke();
    doc.moveDown(0.3);

    for (const li of lines) {
        const name = String(li?.name ?? '');
        const description = li?.description ? String(li.description) : '';
        doc.fontSize(8);
        const descriptionHeight = description ? doc.heightOfString(description, { width: 260 }) : 0;
        doc.fontSize(10);
        keepTogether(doc, doc.heightOfString(name, { width: 260 }) + descriptionHeight);

        const rowY = doc.y;
        doc.fillColor('#0f172a').text(name, COL_X[0], rowY, { width: 260 });
        if (description) {
            doc.fontSize(8).fillColor('#94a3b8').text(description, COL_X[0], doc.y, { width: 260 });
            doc.fontSize(10).fillColor('#0f172a');
        }
        const rowBottom = doc.y;
        doc.text(String(Number(li?.quantity ?? 0)), COL_X[1], rowY, { width: 50, align: 'right' });
        doc.text(money(Number(li?.unitPrice ?? 0)), COL_X[2], rowY, { width: 70, align: 'right' });
        doc.text(money(Number(li?.total ?? 0)), COL_X[3], rowY, { width: 75, align: 'right' });
        doc.y = Math.max(rowBottom, doc.y);
        doc.moveDown(0.6);
    }

    keepTogether(doc, 90);
    doc.moveDown(0.3);
    doc.moveTo(320, doc.y).lineTo(PAGE_RIGHT, doc.y).strokeColor('#e2e8f0').stroke();
    doc.moveDown(0.4);
}

export function drawTotalsRow(doc: Doc, label: string, value: string, bold = false) {
    const y = doc.y;
    doc.fontSize(bold ? 12 : 10).fillColor(bold ? '#0f172a' : '#475569');
    doc.text(label, 320, y, { width: 110, align: 'right' });
    doc.text(value, 435, y, { width: 110, align: 'right' });
    doc.moveDown(bold ? 0.6 : 0.4);
}
