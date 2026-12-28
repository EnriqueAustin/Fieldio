import { jsPDF } from "jspdf";
import type { Quote } from "@/lib/site/quote";

const LEFT = 18;
const RIGHT = 192;
const BOTTOM = 272;
const QTY = 122;
const PRICE = 157;
const LINE = 5;

const INK = "#0f172a";
const MUTE = "#5b6577";
const RULE = "#d5dae3";

// The PDF's built-in Helvetica only has Windows-1252 characters, so anything else (emoji, for example) prints as rubbish.
const printable = (text: string) =>
    text
        .replace(/\u2212/g, "-")
        .replace(/[\t\u00a0]/g, " ")
        .replace(/[^\n\x20-\x7e\u00a1-\u00ff\u2013\u2014\u2018\u2019\u201c\u201d\u2022\u2026\u20ac]/gu, "");

export function quotePdf(q: Quote, madeWith: string): Blob {
    const doc = new jsPDF({ unit: "mm", format: "a4" });
    let y = 24;

    const style = (size: number, weight: "normal" | "bold" = "normal", colour = INK) => {
        doc.setFont("helvetica", weight).setFontSize(size).setTextColor(colour);
    };
    const wrap = (text: string, width: number): string[] => doc.splitTextToSize(printable(text), width);
    const rule = (at: number, colour = RULE) => doc.setDrawColor(colour).setLineWidth(0.25).line(LEFT, at, RIGHT, at);
    const room = (height: number) => {
        if (y + height <= BOTTOM) return false;
        doc.addPage();
        y = 24;
        return true;
    };

    doc.setProperties({ title: printable(`Quote ${q.number} from ${q.business}`), author: printable(q.business) });

    style(18, "bold");
    doc.text(printable(q.number ? `Quote ${q.number}` : "Quote"), RIGHT, y, { align: "right", maxWidth: 65 });
    const name = wrap(q.business, 100);
    doc.text(name, LEFT, y);
    y += (name.length - 1) * 7.3 + 7;
    style(10, "normal", MUTE);
    for (const line of q.contact.flatMap((c) => wrap(c, 100))) {
        doc.text(line, LEFT, y);
        y += LINE;
    }

    y = Math.max(y, 40) + 5;
    rule(y);
    y += 8;
    const top = y;
    style(9, "normal", MUTE);
    doc.text("Quote for", LEFT, y);
    y += 6;
    style(11, "bold");
    for (const line of wrap(q.customer, 95)) {
        doc.text(line, LEFT, y);
        y += LINE;
    }
    style(10);
    for (const line of wrap(q.address, 95)) {
        doc.text(line, LEFT, y);
        y += LINE;
    }
    let side = top;
    for (const [label, value] of [
        ["Date", q.date],
        ["Valid until", q.validUntil],
    ]) {
        if (!value) continue;
        style(10, "normal", MUTE);
        doc.text(label, 130, side);
        style(10);
        doc.text(value, RIGHT, side, { align: "right" });
        side += 6;
    }
    y = Math.max(y, side) + 8;

    const tableHead = () => {
        style(9, "bold", MUTE);
        doc.text("Description", LEFT, y);
        doc.text("Qty", QTY, y, { align: "right" });
        doc.text("Price", PRICE, y, { align: "right" });
        doc.text("Amount", RIGHT, y, { align: "right" });
        y += 3;
        rule(y, INK);
        y += 6;
    };
    tableHead();

    for (const l of q.lines) {
        style(10);
        const text = wrap(l.description, 88);
        if (room(text.length * LINE)) tableHead();
        style(10);
        doc.text(l.qty, QTY, y, { align: "right" });
        doc.text(printable(l.price), PRICE, y, { align: "right" });
        doc.text(printable(l.total), RIGHT, y, { align: "right" });
        for (const line of text) {
            if (room(0)) tableHead();
            style(10);
            doc.text(line, LEFT, y);
            y += LINE;
        }
        rule(y - 1.5);
        y += 4.5;
    }

    room(q.totals.length * 6 + 24);
    y += 2;
    for (const t of q.totals) {
        style(10, "normal", MUTE);
        doc.text(t.label, QTY - 8, y);
        style(10);
        doc.text(printable(t.amount), RIGHT, y, { align: "right" });
        y += 6;
    }
    y += 2;
    style(14, "bold");
    doc.text("Total", QTY - 8, y);
    doc.text(printable(q.total), RIGHT, y, { align: "right" });
    y += 7;
    if (q.deposit) {
        style(10);
        doc.text(q.deposit.label, QTY - 8, y);
        doc.text(printable(q.deposit.amount), RIGHT, y, { align: "right" });
        y += 6;
    }

    if (q.notes) {
        y += 8;
        room(16);
        style(10, "bold");
        doc.text("Notes", LEFT, y);
        y += 6;
        style(10);
        for (const line of wrap(q.notes, RIGHT - LEFT)) {
            room(0);
            doc.text(line, LEFT, y);
            y += LINE;
        }
    }

    const pages = doc.getNumberOfPages();
    for (let page = 1; page <= pages; page++) {
        doc.setPage(page);
        style(8, "normal", MUTE);
        doc.text(madeWith, LEFT, 286);
        if (pages > 1) doc.text(`Page ${page} of ${pages}`, RIGHT, 286, { align: "right" });
    }
    return doc.output("blob");
}
