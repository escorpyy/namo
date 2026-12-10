ALTER TABLE "StockEntry" DROP CONSTRAINT "StockEntry_type_check";--> statement-breakpoint
-- Add ISSUE_RETURN and FINISHED_GOODS to the StockEntryType enum by replacing the type (same approach as 0069 / 0070: a freshly added enum value cannot be used in the same migration run, and the new check uses them).
ALTER TYPE "public"."StockEntryType" RENAME TO "StockEntryType_old";--> statement-breakpoint
CREATE TYPE "public"."StockEntryType" AS ENUM('TRANSFER', 'ADJUSTMENT', 'ISSUE', 'CONSUMPTION', 'ISSUE_RETURN', 'FINISHED_GOODS');--> statement-breakpoint
ALTER TABLE "StockEntry" ALTER COLUMN "entryType" TYPE "public"."StockEntryType" USING "entryType"::text::"public"."StockEntryType";--> statement-breakpoint
DROP TYPE "public"."StockEntryType_old";--> statement-breakpoint
ALTER TABLE "StockEntry" ADD COLUMN "issueEntryId" integer;--> statement-breakpoint
ALTER TABLE "StockEntryLine" ADD COLUMN "unitCost" numeric(18, 6);--> statement-breakpoint
ALTER TABLE "StockEntry" ADD CONSTRAINT "StockEntry_issueEntryId_StockEntry_id_fk" FOREIGN KEY ("issueEntryId") REFERENCES "public"."StockEntry"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "StockEntry_issueEntryId_idx" ON "StockEntry" USING btree ("issueEntryId");--> statement-breakpoint
ALTER TABLE "StockEntry" ADD CONSTRAINT "StockEntry_issue_link_check" CHECK ("StockEntry"."issueEntryId" IS NULL OR "StockEntry"."entryType" = 'ISSUE_RETURN');--> statement-breakpoint
ALTER TABLE "StockEntry" ADD CONSTRAINT "StockEntry_type_check" CHECK (("StockEntry"."entryType" = 'TRANSFER' AND "StockEntry"."toLocationId" IS NOT NULL AND "StockEntry"."locationId" IS DISTINCT FROM "StockEntry"."toLocationId" AND "StockEntry"."direction" IS NULL AND "StockEntry"."reason" IS NULL)
      OR ("StockEntry"."entryType" = 'ADJUSTMENT' AND "StockEntry"."toLocationId" IS NULL AND "StockEntry"."direction" IS NOT NULL AND "StockEntry"."reason" IS NOT NULL)
      OR ("StockEntry"."entryType" IN ('ISSUE', 'CONSUMPTION', 'FINISHED_GOODS') AND "StockEntry"."toLocationId" IS NULL AND "StockEntry"."direction" IS NULL AND "StockEntry"."reason" IS NULL)
      OR ("StockEntry"."entryType" = 'ISSUE_RETURN' AND "StockEntry"."toLocationId" IS NULL AND "StockEntry"."direction" IS NULL AND "StockEntry"."reason" IS NULL AND "StockEntry"."issueEntryId" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "StockEntryLine" ADD CONSTRAINT "StockEntryLine_unitCost_check" CHECK ("StockEntryLine"."unitCost" IS NULL OR "StockEntryLine"."unitCost" >= 0);--> statement-breakpoint
INSERT INTO "namo"."company_link" (tbl, col, link_tbl) VALUES ('StockEntry', 'issueEntryId', 'StockEntry');--> statement-breakpoint
DROP TRIGGER namo_company_consistency ON public."StockEntry";--> statement-breakpoint
CREATE TRIGGER namo_company_consistency BEFORE INSERT OR UPDATE OF "companyId", "branchId", "numberSeriesId", "locationId", "toLocationId", "issueEntryId" ON public."StockEntry" FOR EACH ROW EXECUTE FUNCTION "namo"."enforce_company"();
