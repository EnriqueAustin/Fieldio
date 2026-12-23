-- AlterTable
ALTER TABLE "Invoice" ALTER COLUMN "jobId" DROP NOT NULL,
ADD COLUMN     "voidedJobId" TEXT;

-- AlterTable
ALTER TABLE "DigitalFormSubmission" ADD COLUMN     "replacesId" TEXT,
ADD COLUMN     "voidReason" TEXT,
ADD COLUMN     "voidedAt" TIMESTAMP(3),
ADD COLUMN     "voidedById" TEXT;

-- CreateIndex
CREATE INDEX "Invoice_voidedJobId_idx" ON "Invoice"("voidedJobId");

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_voidedJobId_fkey" FOREIGN KEY ("voidedJobId") REFERENCES "Job"("id") ON DELETE SET NULL ON UPDATE CASCADE;
