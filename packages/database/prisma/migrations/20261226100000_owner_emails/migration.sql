-- CreateEnum
CREATE TYPE "OwnerEmailStatus" AS ENUM ('SENDING', 'SENT', 'FAILED', 'SKIPPED');

-- AlterTable
ALTER TABLE "User" ADD COLUMN "weeklySummaryEmail" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "OwnerEmail" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "status" "OwnerEmailStatus" NOT NULL DEFAULT 'SENDING',
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OwnerEmail_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OwnerEmail_companyId_idx" ON "OwnerEmail"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "OwnerEmail_userId_kind_period_key" ON "OwnerEmail"("userId", "kind", "period");

-- AddForeignKey
ALTER TABLE "OwnerEmail" ADD CONSTRAINT "OwnerEmail_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OwnerEmail" ADD CONSTRAINT "OwnerEmail_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
