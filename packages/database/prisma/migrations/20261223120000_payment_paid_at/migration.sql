-- AlterTable
ALTER TABLE "Payment" ADD COLUMN "paidAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

UPDATE "Payment" SET "paidAt" = "createdAt";

-- The office's "Date received" is free text in metadata, so each row is converted on its own:
-- one unreadable or implausible value keeps createdAt instead of failing the migration.
DO $$
DECLARE
    p RECORD;
    received TIMESTAMP;
BEGIN
    FOR p IN
        SELECT pay."id", pay."createdAt", pay."metadata"->>'paidAt' AS raw,
               COALESCE(z.name, 'Africa/Johannesburg') AS tz
        FROM "Payment" pay
        JOIN "Company" c ON c."id" = pay."companyId"
        LEFT JOIN pg_timezone_names z ON z.name = c."settings"->'regional'->>'timezone'
        WHERE pay."metadata"->>'paidAt' IS NOT NULL
    LOOP
        BEGIN
            received := NULL;
            IF p.raw ~ '^\d{4}-\d{2}-\d{2}$' THEN
                -- A date typed on the day itself keeps the time it was recorded.
                IF p.raw::date <> ((p."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE p.tz)::date THEN
                    received := (p.raw::date::timestamp AT TIME ZONE p.tz) AT TIME ZONE 'UTC';
                END IF;
            ELSIF p.raw ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$' THEN
                received := p.raw::timestamptz AT TIME ZONE 'UTC';
            END IF;
            IF received >= TIMESTAMP '2000-01-01' AND received <= p."createdAt" + INTERVAL '1 day' THEN
                UPDATE "Payment" SET "paidAt" = received WHERE "id" = p."id";
            END IF;
        EXCEPTION WHEN OTHERS THEN
            NULL;
        END;
    END LOOP;
END $$;

-- DropIndex
DROP INDEX "Payment_companyId_idx";

-- CreateIndex
CREATE INDEX "Payment_companyId_paidAt_idx" ON "Payment"("companyId", "paidAt");
