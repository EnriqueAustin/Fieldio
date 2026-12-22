"use client";

import { ChecklistCard } from "./checklist-card";
import { FormsCard } from "./forms-card";
import { SiteHistoryCard } from "./site-history-card";
import { TechJobDocumentsCard } from "../../jobs/job-documents";
import { LineItemsCard } from "./line-items-card";
import { QuoteCard } from "./quote-card";
import { AskOfficeQuoteCard } from "./ask-office-quote-card";
import { ExpensesCard } from "./expenses-card";
import type { useLineItems } from "./use-line-items";
import type { useFieldQuote } from "./use-field-quote";
import type { useExpenses } from "./use-expenses";
import type { PriceBookItem, TechnicianJob } from "./types";

interface WorkTabProps {
    job: TechnicianJob;
    priceBookItems: PriceBookItem[];
    lineItems: ReturnType<typeof useLineItems>;
    quote: ReturnType<typeof useFieldQuote>;
    expenses: ReturnType<typeof useExpenses>;
    onToggleChecklist: (checkId: string, isCompleted: boolean) => void;
    onSendQuote: () => void;
    isSendingQuote: boolean;
    // Field quoting is a company opt-in; when off the tech can only ask the office.
    fieldQuotingEnabled: boolean;
}

export function WorkTab({
    job,
    priceBookItems,
    lineItems,
    quote,
    expenses,
    onToggleChecklist,
    onSendQuote,
    isSendingQuote,
    fieldQuotingEnabled,
}: WorkTabProps) {
    return (
        <>
            <SiteHistoryCard job={job} />

            <TechJobDocumentsCard jobId={job.id} />

            <ChecklistCard job={job} onToggle={onToggleChecklist} />

            {/* On-site forms & CoC — self-contained (renders nothing if no templates). */}
            <FormsCard jobId={job.id} />

            <LineItemsCard
                job={job}
                pbSearch={lineItems.pbSearch}
                setPbSearch={lineItems.setPbSearch}
                newItem={lineItems.newItem}
                setNewItem={lineItems.setNewItem}
                filteredPB={lineItems.filteredPB}
                onSelectPBItem={(item) => lineItems.addPriceBookItem(job.id, item)}
                onSetQuantity={(itemId, quantity) => lineItems.setQuantity(job.id, itemId, quantity)}
                onAddLineItem={() => lineItems.addLineItem(job.id)}
                onRemoveLineItem={(itemId) => lineItems.removeLineItem(job.id, itemId)}
            />

            {fieldQuotingEnabled ? (
                <QuoteCard
                    job={job}
                    priceBookItems={priceBookItems}
                    quoteSearch={quote.quoteSearch}
                    setQuoteSearch={quote.setQuoteSearch}
                    quoteItems={quote.quoteItems}
                    setQuoteItems={quote.setQuoteItems}
                    onAddQuoteItem={quote.addQuoteItem}
                    onSendQuote={onSendQuote}
                    isSending={isSendingQuote}
                />
            ) : (
                <AskOfficeQuoteCard job={job} />
            )}

            <ExpensesCard
                newExpense={expenses.newExpense}
                setNewExpense={expenses.setNewExpense}
                setExpenseReceipt={expenses.setExpenseReceipt}
                onSubmit={() => expenses.submitExpense(job.id)}
                expenses={job.myExpenses ?? []}
            />
        </>
    );
}
