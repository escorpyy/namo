ALTER TABLE "StockEntryCost" ADD COLUMN "purchaseBillId" integer;--> statement-breakpoint
ALTER TABLE "StockEntryCost" ADD CONSTRAINT "StockEntryCost_purchaseBillId_PurchaseBill_id_fk" FOREIGN KEY ("purchaseBillId") REFERENCES "public"."PurchaseBill"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "StockEntryCost_purchaseBillId_idx" ON "StockEntryCost" USING btree ("purchaseBillId");--> statement-breakpoint
INSERT INTO "namo"."company_link" (tbl, col, link_tbl) VALUES ('StockEntryCost', 'purchaseBillId', 'PurchaseBill');--> statement-breakpoint
DROP TRIGGER namo_company_consistency ON public."StockEntryCost";--> statement-breakpoint
CREATE TRIGGER namo_company_consistency BEFORE INSERT OR UPDATE OF "stockEntryId", "generalLedgerId", "purchaseBillId" ON public."StockEntryCost" FOR EACH ROW EXECUTE FUNCTION "namo"."enforce_company"();
