-- AlterTable
ALTER TABLE "CallLog" ADD COLUMN     "callbackDoneAt" TIMESTAMP(3),
ADD COLUMN     "callbackDoneById" TEXT;

-- AlterTable
ALTER TABLE "DocumentFile" ADD COLUMN     "visibleToTech" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "Estimate" ADD COLUMN     "declineNote" TEXT,
ADD COLUMN     "declineReason" TEXT,
ADD COLUMN     "firstViewedAt" TIMESTAMP(3),
ADD COLUMN     "lastViewedAt" TIMESTAMP(3),
ADD COLUMN     "viewCount" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "JobPhoto" ADD COLUMN     "markedUpFromId" TEXT,
ADD COLUMN     "tag" TEXT;

-- CreateIndex
CREATE INDEX "NotificationLog_providerId_idx" ON "NotificationLog"("providerId");
