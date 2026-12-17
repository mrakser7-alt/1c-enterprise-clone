ALTER TABLE "sales" ADD COLUMN "completed_at" TIMESTAMPTZ(3);
UPDATE "sales" AS s SET "completed_at" = COALESCE(
  (SELECT MIN(m."created_at") FROM "movements" m WHERE m."type" = 'sale' AND m."document" = s."number"),
  s."created_at"
) WHERE s."status" = 'completed';
CREATE INDEX "sales_completed_at_idx" ON "sales"("completed_at");
