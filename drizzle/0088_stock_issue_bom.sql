ALTER TABLE "StockEntry" ADD COLUMN "bomId" integer;--> statement-breakpoint
ALTER TABLE "StockEntry" ADD COLUMN "bomQty" numeric(18, 6);--> statement-breakpoint
ALTER TABLE "StockEntry" ADD CONSTRAINT "StockEntry_bomId_Bom_id_fk" FOREIGN KEY ("bomId") REFERENCES "public"."Bom"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "StockEntry" ADD CONSTRAINT "StockEntry_bom_check" CHECK (("StockEntry"."bomId" IS NULL AND "StockEntry"."bomQty" IS NULL) OR ("StockEntry"."entryType" = 'ISSUE' AND "StockEntry"."bomId" IS NOT NULL AND "StockEntry"."bomQty" IS NOT NULL AND "StockEntry"."bomQty" > 0));--> statement-breakpoint
INSERT INTO "namo"."company_link" (tbl, col, link_tbl) VALUES ('StockEntry', 'bomId', 'Bom');--> statement-breakpoint
DROP TRIGGER namo_company_consistency ON public."StockEntry";--> statement-breakpoint
CREATE TRIGGER namo_company_consistency BEFORE INSERT OR UPDATE OF "companyId", "branchId", "numberSeriesId", "locationId", "toLocationId", "issueEntryId", "bomId" ON public."StockEntry" FOR EACH ROW EXECUTE FUNCTION "namo"."enforce_company"();
