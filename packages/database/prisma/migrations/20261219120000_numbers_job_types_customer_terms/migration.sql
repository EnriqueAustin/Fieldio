-- CreateEnum
CREATE TYPE "CustomerType" AS ENUM ('RESIDENTIAL', 'COMMERCIAL', 'BODY_CORPORATE');

-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "estimateSequence" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "jobSequence" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Customer" ADD COLUMN     "contactPerson" TEXT,
ADD COLUMN     "customerType" "CustomerType" NOT NULL DEFAULT 'RESIDENTIAL',
ADD COLUMN     "paymentTermsDays" INTEGER;

-- AlterTable
ALTER TABLE "Estimate" ADD COLUMN     "number" INTEGER,
ADD COLUMN     "templateId" TEXT;

-- AlterTable
ALTER TABLE "Job" ADD COLUMN     "number" INTEGER;

-- AlterTable
ALTER TABLE "JobChecklist" ADD COLUMN     "position" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "required" BOOLEAN NOT NULL DEFAULT false;

-- Every checklist item used to block completion; keep that for existing rows.
UPDATE "JobChecklist" SET "required" = true;

-- Backfill numbers per company in creation order, then move the counters past them.
UPDATE "Job" j SET "number" = n.rn
FROM (SELECT "id", ROW_NUMBER() OVER (PARTITION BY "companyId" ORDER BY "createdAt", "id") AS rn FROM "Job") n
WHERE j."id" = n."id";

UPDATE "Estimate" e SET "number" = n.rn
FROM (SELECT "id", ROW_NUMBER() OVER (PARTITION BY "companyId" ORDER BY "createdAt", "id") AS rn FROM "Estimate") n
WHERE e."id" = n."id";

UPDATE "Company" c SET "jobSequence" = COALESCE((SELECT MAX("number") FROM "Job" WHERE "companyId" = c."id"), 0);
UPDATE "Company" c SET "estimateSequence" = COALESCE((SELECT MAX("number") FROM "Estimate" WHERE "companyId" = c."id"), 0);

-- CreateIndex
CREATE UNIQUE INDEX "Estimate_companyId_number_key" ON "Estimate"("companyId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "Job_companyId_number_key" ON "Job"("companyId", "number");

-- AddForeignKey
ALTER TABLE "Estimate" ADD CONSTRAINT "Estimate_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "JobTemplate"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Numbers are assigned in the database so every insert path gets one. The UPDATE
-- row-locks the company until the inserting transaction ends, so concurrent
-- inserts never share or skip a number (same scheme as Company.invoiceSequence).
CREATE OR REPLACE FUNCTION fieldio_assign_job_number() RETURNS trigger AS $$
BEGIN
  IF NEW."number" IS NULL THEN
    UPDATE "Company" SET "jobSequence" = "jobSequence" + 1
    WHERE "id" = NEW."companyId"
    RETURNING "jobSequence" INTO NEW."number";
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION fieldio_assign_estimate_number() RETURNS trigger AS $$
BEGIN
  IF NEW."number" IS NULL THEN
    UPDATE "Company" SET "estimateSequence" = "estimateSequence" + 1
    WHERE "id" = NEW."companyId"
    RETURNING "estimateSequence" INTO NEW."number";
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Job_assign_number" BEFORE INSERT ON "Job"
FOR EACH ROW EXECUTE FUNCTION fieldio_assign_job_number();

CREATE TRIGGER "Estimate_assign_number" BEFORE INSERT ON "Estimate"
FOR EACH ROW EXECUTE FUNCTION fieldio_assign_estimate_number();
