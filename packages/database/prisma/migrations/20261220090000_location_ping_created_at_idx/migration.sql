-- The daily location clean-up deletes pings by age across every company and
-- technician. The existing (userId, createdAt) index can't serve a
-- createdAt-only range, so without this the clean-up scans the whole table.
-- CreateIndex
CREATE INDEX "UserLocationPing_createdAt_idx" ON "UserLocationPing"("createdAt");
