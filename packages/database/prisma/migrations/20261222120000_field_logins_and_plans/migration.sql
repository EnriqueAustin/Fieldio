-- CreateEnum
CREATE TYPE "CompanyPlan" AS ENUM ('SOLO', 'TEAM', 'CREW');

-- CreateEnum
CREATE TYPE "CompanyBillingStatus" AS ENUM ('TRIAL', 'PAID', 'UNPAID');

-- CreateEnum
CREATE TYPE "CredentialTokenKind" AS ENUM ('PASSWORD', 'PIN');

-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "billingStatus" "CompanyBillingStatus" NOT NULL DEFAULT 'PAID',
ADD COLUMN     "plan" "CompanyPlan",
ADD COLUMN     "trialEndsAt" TIMESTAMP(3),
ADD COLUMN     "userLimit" INTEGER;

-- AlterTable
ALTER TABLE "PasswordResetToken" ADD COLUMN     "kind" "CredentialTokenKind" NOT NULL DEFAULT 'PASSWORD';

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "phone" TEXT,
ADD COLUMN     "pinFailedCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "pinHash" TEXT,
ADD COLUMN     "pinLockedUntil" TIMESTAMP(3),
ADD COLUMN     "worksInField" BOOLEAN NOT NULL DEFAULT false,
ALTER COLUMN "email" DROP NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "User_phone_key" ON "User"("phone");

