CREATE TABLE "StockEntryCost" (
	"id" serial PRIMARY KEY NOT NULL,
	"stockEntryId" integer NOT NULL,
	"lineNumber" integer NOT NULL,
	"generalLedgerId" integer NOT NULL,
	"amount" numeric(18, 6) NOT NULL,
	"remarks" varchar(255),
	"createdAt" timestamp (3) DEFAULT now() NOT NULL,
	CONSTRAINT "StockEntryCost_lineNumber_check" CHECK ("StockEntryCost"."lineNumber" > 0),
	CONSTRAINT "StockEntryCost_amount_check" CHECK ("StockEntryCost"."amount" > 0)
);
--> statement-breakpoint
-- Receipts saved before this change (the feature is unreleased) are not linked to an issue: draft ones go; the new check is NOT VALID so any confirmed leftover stays readable.
DELETE FROM "StockEntry" WHERE "entryType" = 'FINISHED_GOODS' AND "issueEntryId" IS NULL AND NOT "isConfirmed";--> statement-breakpoint
ALTER TABLE "StockEntry" DROP CONSTRAINT "StockEntry_type_check";--> statement-breakpoint
ALTER TABLE "StockEntry" DROP CONSTRAINT "StockEntry_issue_link_check";--> statement-breakpoint
ALTER TABLE "StockEntryLine" ADD COLUMN "consumedRate" numeric(18, 6);--> statement-breakpoint
ALTER TABLE "StockEntryCost" ADD CONSTRAINT "StockEntryCost_stockEntryId_StockEntry_id_fk" FOREIGN KEY ("stockEntryId") REFERENCES "public"."StockEntry"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "StockEntryCost" ADD CONSTRAINT "StockEntryCost_generalLedgerId_GeneralLedger_id_fk" FOREIGN KEY ("generalLedgerId") REFERENCES "public"."GeneralLedger"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "StockEntryCost_stockEntryId_lineNumber_key" ON "StockEntryCost" USING btree ("stockEntryId","lineNumber");--> statement-breakpoint
CREATE INDEX "StockEntryCost_generalLedgerId_idx" ON "StockEntryCost" USING btree ("generalLedgerId");--> statement-breakpoint
CREATE UNIQUE INDEX "StockEntry_one_receipt_per_issue_key" ON "StockEntry" USING btree ("issueEntryId") WHERE "StockEntry"."entryType" = 'FINISHED_GOODS' AND "StockEntry"."reversedAt" IS NULL;--> statement-breakpoint
ALTER TABLE "StockEntry" ADD CONSTRAINT "StockEntry_type_check" CHECK (("StockEntry"."entryType" = 'TRANSFER' AND "StockEntry"."toLocationId" IS NOT NULL AND "StockEntry"."locationId" IS DISTINCT FROM "StockEntry"."toLocationId" AND "StockEntry"."direction" IS NULL AND "StockEntry"."reason" IS NULL)
      OR ("StockEntry"."entryType" = 'ADJUSTMENT' AND "StockEntry"."toLocationId" IS NULL AND "StockEntry"."direction" IS NOT NULL AND "StockEntry"."reason" IS NOT NULL)
      OR ("StockEntry"."entryType" IN ('ISSUE', 'CONSUMPTION') AND "StockEntry"."toLocationId" IS NULL AND "StockEntry"."direction" IS NULL AND "StockEntry"."reason" IS NULL)
      OR ("StockEntry"."entryType" IN ('ISSUE_RETURN', 'FINISHED_GOODS') AND "StockEntry"."toLocationId" IS NULL AND "StockEntry"."direction" IS NULL AND "StockEntry"."reason" IS NULL AND "StockEntry"."issueEntryId" IS NOT NULL)) NOT VALID;--> statement-breakpoint
ALTER TABLE "StockEntry" ADD CONSTRAINT "StockEntry_issue_link_check" CHECK ("StockEntry"."issueEntryId" IS NULL OR "StockEntry"."entryType" IN ('ISSUE_RETURN', 'FINISHED_GOODS'));--> statement-breakpoint
ALTER TABLE "StockEntryLine" ADD CONSTRAINT "StockEntryLine_consumedRate_check" CHECK ("StockEntryLine"."consumedRate" IS NULL OR "StockEntryLine"."consumedRate" >= 0);--> statement-breakpoint
INSERT INTO "namo"."company_source" (tbl, ord, via_col, via_tbl) VALUES ('StockEntryCost', 1, 'stockEntryId', 'StockEntry');--> statement-breakpoint
INSERT INTO "namo"."company_link" (tbl, col, link_tbl) VALUES ('StockEntryCost', 'generalLedgerId', 'GeneralLedger');--> statement-breakpoint
CREATE TRIGGER namo_company_consistency BEFORE INSERT OR UPDATE OF "stockEntryId", "generalLedgerId" ON public."StockEntryCost" FOR EACH ROW EXECUTE FUNCTION "namo"."enforce_company"();