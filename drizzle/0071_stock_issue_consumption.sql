ALTER TABLE "StockEntry" DROP CONSTRAINT "StockEntry_type_check";--> statement-breakpoint
-- Add ISSUE and CONSUMPTION to the StockEntryType enum by replacing the type (same approach as 0048 / 0069: a freshly added enum value cannot be used in the same migration run, and the new check uses them).
ALTER TYPE "public"."StockEntryType" RENAME TO "StockEntryType_old";--> statement-breakpoint
CREATE TYPE "public"."StockEntryType" AS ENUM('TRANSFER', 'ADJUSTMENT', 'ISSUE', 'CONSUMPTION');--> statement-breakpoint
ALTER TABLE "StockEntry" ALTER COLUMN "entryType" TYPE "public"."StockEntryType" USING "entryType"::text::"public"."StockEntryType";--> statement-breakpoint
DROP TYPE "public"."StockEntryType_old";--> statement-breakpoint
ALTER TABLE "StockEntry" ADD COLUMN "issuedTo" varchar(100);--> statement-breakpoint
ALTER TABLE "StockEntry" ADD CONSTRAINT "StockEntry_type_check" CHECK (("StockEntry"."entryType" = 'TRANSFER' AND "StockEntry"."toLocationId" IS NOT NULL AND "StockEntry"."locationId" IS DISTINCT FROM "StockEntry"."toLocationId" AND "StockEntry"."direction" IS NULL AND "StockEntry"."reason" IS NULL)
      OR ("StockEntry"."entryType" = 'ADJUSTMENT' AND "StockEntry"."toLocationId" IS NULL AND "StockEntry"."direction" IS NOT NULL AND "StockEntry"."reason" IS NOT NULL)
      OR ("StockEntry"."entryType" IN ('ISSUE', 'CONSUMPTION') AND "StockEntry"."toLocationId" IS NULL AND "StockEntry"."direction" IS NULL AND "StockEntry"."reason" IS NULL));