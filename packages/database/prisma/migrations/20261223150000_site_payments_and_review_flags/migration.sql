-- CreateEnum
CREATE TYPE "SitePaymentMethod" AS ENUM ('CASH', 'EFT', 'CARD_MACHINE');

-- AlterTable
ALTER TABLE "AuditLog" ADD COLUMN     "officeOnly" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "TimeEntry" ADD COLUMN     "needsReview" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "SitePayment" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "amount" DECIMAL(65,30),
    "method" "SitePaymentMethod" NOT NULL,
    "reference" TEXT,
    "takenAt" TIMESTAMP(3) NOT NULL,
    "recordedById" TEXT NOT NULL,
    "note" TEXT,
    "paymentId" TEXT,
    "attachedAt" TIMESTAMP(3),
    "removedAt" TIMESTAMP(3),
    "removedById" TEXT,
    "removedReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SitePayment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SitePayment_paymentId_key" ON "SitePayment"("paymentId");

-- CreateIndex
CREATE INDEX "SitePayment_companyId_jobId_idx" ON "SitePayment"("companyId", "jobId");

-- AddForeignKey
ALTER TABLE "SitePayment" ADD CONSTRAINT "SitePayment_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SitePayment" ADD CONSTRAINT "SitePayment_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SitePayment" ADD CONSTRAINT "SitePayment_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SitePayment" ADD CONSTRAINT "SitePayment_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Entries closed at the cap so far carry the mark in their description. One the office has corrected needs no check.
UPDATE "TimeEntry" t
SET "needsReview" = NOT EXISTS (
        SELECT 1 FROM "AuditLog" a WHERE a."entityId" = t."id" AND a."action" = 'TIME_ENTRY_UPDATED'
    ),
    "description" = NULLIF(TRIM(REPLACE(t."description", '[auto-closed at 12h — needs review]', '')), '')
WHERE t."description" LIKE '%[auto-closed at 12h — needs review]%';

-- Notes written by the office are office-only. Pause reasons and quote requests come from the job itself.
UPDATE "AuditLog" n
SET "officeOnly" = true
FROM "User" u
WHERE u."id" = n."userId"
  AND n."action" = 'JOB_NOTE_ADDED'
  AND COALESCE(n."metadata"->>'kind', 'internal_note') = 'internal_note'
  AND u."role" <> 'TECHNICIAN';
