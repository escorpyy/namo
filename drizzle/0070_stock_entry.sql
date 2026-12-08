CREATE TYPE "public"."StockAdjustmentDirection" AS ENUM('INCREASE', 'DECREASE');--> statement-breakpoint
CREATE TYPE "public"."StockAdjustmentReason" AS ENUM('PHYSICAL_COUNT', 'DAMAGED', 'EXPIRED', 'WASTAGE', 'LOST_OR_STOLEN', 'FOUND', 'OTHER');--> statement-breakpoint
CREATE TYPE "public"."StockEntryType" AS ENUM('TRANSFER', 'ADJUSTMENT');--> statement-breakpoint
-- Add STOCK_ENTRY to the StockSourceType enum by replacing the type (same approach as 0048: a freshly added enum value cannot be used in the same migration run).
ALTER TYPE "public"."StockSourceType" RENAME TO "StockSourceType_old";--> statement-breakpoint
CREATE TYPE "public"."StockSourceType" AS ENUM('PURCHASE_CHALLAN', 'PURCHASE_BILL', 'SALES_CHALLAN', 'SALES_INVOICE', 'OPENING_STOCK', 'SALES_RETURN', 'PURCHASE_RETURN', 'STOCK_ENTRY');--> statement-breakpoint
ALTER TABLE "StockMovement" ALTER COLUMN "sourceType" TYPE "public"."StockSourceType" USING "sourceType"::text::"public"."StockSourceType";--> statement-breakpoint
DROP TYPE "public"."StockSourceType_old";--> statement-breakpoint
CREATE TABLE "StockEntry" (
	"id" serial PRIMARY KEY NOT NULL,
	"companyId" integer NOT NULL,
	"branchId" integer NOT NULL,
	"entryType" "StockEntryType" NOT NULL,
	"entryNumber" varchar(30) NOT NULL,
	"numberSeriesId" integer,
	"entryDate" date NOT NULL,
	"fiscalYear" varchar(15) NOT NULL,
	"locationId" integer,
	"toLocationId" integer,
	"direction" "StockAdjustmentDirection",
	"reason" "StockAdjustmentReason",
	"remarks" varchar(1024),
	"isConfirmed" boolean DEFAULT false NOT NULL,
	"confirmedAt" timestamp (3),
	"confirmedBy" integer,
	"reversedAt" timestamp (3),
	"reversedBy" integer,
	"reversalReason" varchar(255),
	"createdBy" integer,
	"createdAt" timestamp (3) DEFAULT now() NOT NULL,
	"updatedAt" timestamp (3) NOT NULL,
	CONSTRAINT "StockEntry_confirmed_check" CHECK (NOT "StockEntry"."isConfirmed" OR "StockEntry"."confirmedAt" IS NOT NULL),
	CONSTRAINT "StockEntry_reversed_check" CHECK ("StockEntry"."reversedAt" IS NULL OR "StockEntry"."isConfirmed"),
	CONSTRAINT "StockEntry_type_check" CHECK (("StockEntry"."entryType" = 'TRANSFER' AND "StockEntry"."toLocationId" IS NOT NULL AND "StockEntry"."locationId" IS DISTINCT FROM "StockEntry"."toLocationId" AND "StockEntry"."direction" IS NULL AND "StockEntry"."reason" IS NULL)
      OR ("StockEntry"."entryType" = 'ADJUSTMENT' AND "StockEntry"."toLocationId" IS NULL AND "StockEntry"."direction" IS NOT NULL AND "StockEntry"."reason" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "StockEntryLine" (
	"id" serial PRIMARY KEY NOT NULL,
	"stockEntryId" integer NOT NULL,
	"lineNumber" integer NOT NULL,
	"productId" integer NOT NULL,
	"altQty" numeric(18, 6),
	"altUnitId" integer,
	"qty" numeric(18, 6) NOT NULL,
	"unitId" integer NOT NULL,
	"batchNo" varchar(50),
	"expiryDate" date,
	"createdAt" timestamp (3) DEFAULT now() NOT NULL,
	CONSTRAINT "StockEntryLine_lineNumber_check" CHECK ("StockEntryLine"."lineNumber" > 0),
	CONSTRAINT "StockEntryLine_qty_check" CHECK ("StockEntryLine"."qty" > 0),
	CONSTRAINT "StockEntryLine_alt_pair_check" CHECK (("StockEntryLine"."altQty" IS NULL) = ("StockEntryLine"."altUnitId" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "StockEntry" ADD CONSTRAINT "StockEntry_companyId_Company_id_fk" FOREIGN KEY ("companyId") REFERENCES "public"."Company"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "StockEntry" ADD CONSTRAINT "StockEntry_branchId_Branch_id_fk" FOREIGN KEY ("branchId") REFERENCES "public"."Branch"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "StockEntry" ADD CONSTRAINT "StockEntry_numberSeriesId_NumberSeries_id_fk" FOREIGN KEY ("numberSeriesId") REFERENCES "public"."NumberSeries"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "StockEntry" ADD CONSTRAINT "StockEntry_locationId_Location_id_fk" FOREIGN KEY ("locationId") REFERENCES "public"."Location"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "StockEntry" ADD CONSTRAINT "StockEntry_toLocationId_Location_id_fk" FOREIGN KEY ("toLocationId") REFERENCES "public"."Location"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "StockEntry" ADD CONSTRAINT "StockEntry_confirmedBy_User_id_fk" FOREIGN KEY ("confirmedBy") REFERENCES "public"."User"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "StockEntry" ADD CONSTRAINT "StockEntry_reversedBy_User_id_fk" FOREIGN KEY ("reversedBy") REFERENCES "public"."User"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "StockEntry" ADD CONSTRAINT "StockEntry_createdBy_User_id_fk" FOREIGN KEY ("createdBy") REFERENCES "public"."User"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "StockEntryLine" ADD CONSTRAINT "StockEntryLine_stockEntryId_StockEntry_id_fk" FOREIGN KEY ("stockEntryId") REFERENCES "public"."StockEntry"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "StockEntryLine" ADD CONSTRAINT "StockEntryLine_productId_Product_id_fk" FOREIGN KEY ("productId") REFERENCES "public"."Product"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "StockEntryLine" ADD CONSTRAINT "StockEntryLine_altUnitId_ProductUnit_id_fk" FOREIGN KEY ("altUnitId") REFERENCES "public"."ProductUnit"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "StockEntryLine" ADD CONSTRAINT "StockEntryLine_unitId_ProductUnit_id_fk" FOREIGN KEY ("unitId") REFERENCES "public"."ProductUnit"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "StockEntry_branchId_fiscalYear_entryNumber_key" ON "StockEntry" USING btree ("branchId","fiscalYear","entryNumber");--> statement-breakpoint
CREATE INDEX "StockEntry_companyId_idx" ON "StockEntry" USING btree ("companyId");--> statement-breakpoint
CREATE INDEX "StockEntry_branchId_idx" ON "StockEntry" USING btree ("branchId");--> statement-breakpoint
CREATE INDEX "StockEntry_fiscalYear_idx" ON "StockEntry" USING btree ("fiscalYear");--> statement-breakpoint
CREATE INDEX "StockEntry_entryDate_idx" ON "StockEntry" USING btree ("entryDate");--> statement-breakpoint
CREATE INDEX "StockEntry_locationId_idx" ON "StockEntry" USING btree ("locationId");--> statement-breakpoint
CREATE INDEX "StockEntry_toLocationId_idx" ON "StockEntry" USING btree ("toLocationId");--> statement-breakpoint
CREATE UNIQUE INDEX "StockEntryLine_stockEntryId_lineNumber_key" ON "StockEntryLine" USING btree ("stockEntryId","lineNumber");--> statement-breakpoint
CREATE INDEX "StockEntryLine_productId_idx" ON "StockEntryLine" USING btree ("productId");--> statement-breakpoint
CREATE INDEX "StockEntryLine_altUnitId_idx" ON "StockEntryLine" USING btree ("altUnitId");--> statement-breakpoint
CREATE INDEX "StockEntryLine_unitId_idx" ON "StockEntryLine" USING btree ("unitId");--> statement-breakpoint
INSERT INTO "namo"."company_source" (tbl, ord, via_col, via_tbl) VALUES
  ('StockEntry', 1, NULL, NULL),
  ('StockEntryLine', 1, 'stockEntryId', 'StockEntry');--> statement-breakpoint
INSERT INTO "namo"."company_link" (tbl, col, link_tbl) VALUES
  ('StockEntry', 'branchId', 'Branch'),
  ('StockEntry', 'numberSeriesId', 'NumberSeries'),
  ('StockEntry', 'locationId', 'Location'),
  ('StockEntry', 'toLocationId', 'Location'),
  ('StockEntryLine', 'productId', 'Product'),
  ('StockEntryLine', 'altUnitId', 'ProductUnit'),
  ('StockEntryLine', 'unitId', 'ProductUnit');--> statement-breakpoint
CREATE TRIGGER namo_company_consistency BEFORE INSERT OR UPDATE OF "companyId", "branchId", "numberSeriesId", "locationId", "toLocationId" ON public."StockEntry" FOR EACH ROW EXECUTE FUNCTION "namo"."enforce_company"();--> statement-breakpoint
CREATE TRIGGER namo_company_consistency BEFORE INSERT OR UPDATE OF "stockEntryId", "productId", "altUnitId", "unitId" ON public."StockEntryLine" FOR EACH ROW EXECUTE FUNCTION "namo"."enforce_company"();
