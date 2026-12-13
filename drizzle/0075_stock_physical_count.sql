ALTER TABLE "StockEntry" DROP CONSTRAINT "StockEntry_type_check";--> statement-breakpoint
ALTER TABLE "StockEntry" DROP CONSTRAINT "StockEntry_issue_link_check";--> statement-breakpoint
DROP INDEX "StockEntry_one_receipt_per_issue_key";--> statement-breakpoint
-- Add PHYSICAL to the StockEntryType enum by replacing the type (as in 0072: a freshly added enum value cannot be used in the same migration run, and the new check uses it).
ALTER TYPE "public"."StockEntryType" RENAME TO "StockEntryType_old";--> statement-breakpoint
CREATE TYPE "public"."StockEntryType" AS ENUM('TRANSFER', 'ADJUSTMENT', 'ISSUE', 'CONSUMPTION', 'ISSUE_RETURN', 'FINISHED_GOODS', 'PHYSICAL');--> statement-breakpoint
ALTER TABLE "StockEntry" ALTER COLUMN "entryType" TYPE "public"."StockEntryType" USING "entryType"::text::"public"."StockEntryType";--> statement-breakpoint
DROP TYPE "public"."StockEntryType_old";--> statement-breakpoint
ALTER TABLE "StockEntry" ADD CONSTRAINT "StockEntry_issue_link_check" CHECK ("StockEntry"."issueEntryId" IS NULL OR "StockEntry"."entryType" IN ('ISSUE_RETURN', 'FINISHED_GOODS'));--> statement-breakpoint
CREATE UNIQUE INDEX "StockEntry_one_receipt_per_issue_key" ON "StockEntry" USING btree ("issueEntryId") WHERE "StockEntry"."entryType" = 'FINISHED_GOODS' AND "StockEntry"."reversedAt" IS NULL;--> statement-breakpoint
ALTER TABLE "StockEntryLine" DROP CONSTRAINT "StockEntryLine_qty_check";--> statement-breakpoint
ALTER TABLE "StockEntryLine" ADD COLUMN "bookQty" numeric(18, 6);--> statement-breakpoint
ALTER TABLE "StockEntry" ADD CONSTRAINT "StockEntry_type_check" CHECK (("StockEntry"."entryType" = 'TRANSFER' AND "StockEntry"."toLocationId" IS NOT NULL AND "StockEntry"."locationId" IS DISTINCT FROM "StockEntry"."toLocationId" AND "StockEntry"."direction" IS NULL AND "StockEntry"."reason" IS NULL)
      OR ("StockEntry"."entryType" = 'ADJUSTMENT' AND "StockEntry"."toLocationId" IS NULL AND "StockEntry"."direction" IS NOT NULL AND "StockEntry"."reason" IS NOT NULL)
      OR ("StockEntry"."entryType" IN ('ISSUE', 'CONSUMPTION') AND "StockEntry"."toLocationId" IS NULL AND "StockEntry"."direction" IS NULL AND "StockEntry"."reason" IS NULL)
      OR ("StockEntry"."entryType" IN ('ISSUE_RETURN', 'FINISHED_GOODS') AND "StockEntry"."toLocationId" IS NULL AND "StockEntry"."direction" IS NULL AND "StockEntry"."reason" IS NULL AND "StockEntry"."issueEntryId" IS NOT NULL)
      OR ("StockEntry"."entryType" = 'PHYSICAL' AND "StockEntry"."toLocationId" IS NULL AND "StockEntry"."direction" IS NULL AND "StockEntry"."reason" IS NULL));--> statement-breakpoint
ALTER TABLE "StockEntryLine" ADD CONSTRAINT "StockEntryLine_qty_check" CHECK ("StockEntryLine"."qty" > 0 OR ("StockEntryLine"."bookQty" IS NOT NULL AND "StockEntryLine"."qty" = 0));
