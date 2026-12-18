-- AlterEnum
ALTER TYPE "NotificationDeliveryStatus" ADD VALUE 'SKIPPED';

-- AlterTable
ALTER TABLE "Customer" ADD COLUMN     "messagingOptOutAt" TIMESTAMP(3);
