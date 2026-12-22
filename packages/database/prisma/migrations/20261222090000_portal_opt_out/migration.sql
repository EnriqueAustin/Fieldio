-- AlterTable
ALTER TABLE "AuditLog" ALTER COLUMN "userId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "Customer" ADD COLUMN     "emailOptOutAt" TIMESTAMP(3);
