-- AlterTable
ALTER TABLE "Estimate" ADD COLUMN     "depositPercent" DECIMAL(65,30);

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "estimateId" TEXT,
ALTER COLUMN "invoiceId" DROP NOT NULL;

-- Money must always belong to an invoice or to a quote's deposit.
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_invoice_or_estimate_check" CHECK ("invoiceId" IS NOT NULL OR "estimateId" IS NOT NULL);

-- CreateIndex
CREATE INDEX "Payment_estimateId_idx" ON "Payment"("estimateId");

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_estimateId_fkey" FOREIGN KEY ("estimateId") REFERENCES "Estimate"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
