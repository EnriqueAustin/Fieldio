-- Job costing: snapshot what each line item cost the company.
ALTER TABLE "JobLineItem" ADD COLUMN "unitCost" DECIMAL(65,30);
ALTER TABLE "JobLineItem" ADD COLUMN "priceBookItemId" TEXT;

-- Backfill from the company's price book by item name, where it has a cost.
-- Older lines with no matching priced item stay NULL ("cost unknown").
UPDATE "JobLineItem" li
SET "unitCost" = pb."costPrice",
    "priceBookItemId" = pb."id"
FROM "Job" j, "PriceBookItem" pb
WHERE li."jobId" = j."id"
  AND pb."companyId" = j."companyId"
  AND lower(pb."name") = lower(li."name")
  AND pb."costPrice" IS NOT NULL
  AND li."unitCost" IS NULL;
