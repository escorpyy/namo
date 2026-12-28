CREATE TABLE "DepreciationRun" (
	"id" serial PRIMARY KEY NOT NULL,
	"companyId" integer NOT NULL,
	"branchId" integer NOT NULL,
	"fy" integer NOT NULL,
	"month" integer NOT NULL,
	"voucherId" integer NOT NULL,
	"reversalVoucherId" integer,
	"amount" numeric(18, 6) NOT NULL,
	"createdBy" integer,
	"createdAt" timestamp (3) DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "DepreciationRunLine" (
	"id" serial PRIMARY KEY NOT NULL,
	"runId" integer NOT NULL,
	"assetId" integer NOT NULL,
	"amount" numeric(18, 6) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "FixedAsset" (
	"id" serial PRIMARY KEY NOT NULL,
	"companyId" integer NOT NULL,
	"branchId" integer NOT NULL,
	"code" varchar(20) NOT NULL,
	"name" varchar(150) NOT NULL,
	"pool" varchar(1) NOT NULL,
	"productId" integer,
	"purchaseBillLineId" integer,
	"billQty" numeric(18, 6),
	"acquiredDate" date NOT NULL,
	"startDate" date NOT NULL,
	"cost" numeric(18, 6) NOT NULL,
	"salvage" numeric(18, 6) DEFAULT '0' NOT NULL,
	"method" varchar(18) DEFAULT 'STRAIGHT_LINE' NOT NULL,
	"lifeMonths" integer,
	"ratePercent" numeric(5, 2),
	"priorAccumulated" numeric(18, 6) DEFAULT '0' NOT NULL,
	"inTaxOpening" boolean DEFAULT false NOT NULL,
	"assetGLId" integer NOT NULL,
	"accumulatedGLId" integer NOT NULL,
	"expenseGLId" integer NOT NULL,
	"disposedDate" date,
	"proceeds" numeric(18, 6) DEFAULT '0' NOT NULL,
	"remarks" varchar(200) DEFAULT '' NOT NULL,
	"createdBy" integer,
	"createdAt" timestamp (3) DEFAULT now() NOT NULL,
	"updatedAt" timestamp (3) NOT NULL,
	CONSTRAINT "FixedAsset_pool_check" CHECK ("FixedAsset"."pool" in ('A','B','C','D','E')),
	CONSTRAINT "FixedAsset_method_check" CHECK ("FixedAsset"."method" in ('STRAIGHT_LINE','WRITTEN_DOWN_VALUE')),
	CONSTRAINT "FixedAsset_amount_check" CHECK ("FixedAsset"."cost" > 0 and "FixedAsset"."salvage" >= 0 and "FixedAsset"."priorAccumulated" >= 0 and "FixedAsset"."salvage" + "FixedAsset"."priorAccumulated" <= "FixedAsset"."cost" and "FixedAsset"."proceeds" >= 0)
);
--> statement-breakpoint
CREATE TABLE "TaxPoolYear" (
	"id" serial PRIMARY KEY NOT NULL,
	"companyId" integer NOT NULL,
	"fy" integer NOT NULL,
	"pool" varchar(1) NOT NULL,
	"openingBase" numeric(18, 6),
	"repair" numeric(18, 6) DEFAULT '0' NOT NULL,
	"emptied" boolean DEFAULT false NOT NULL,
	"extraRate" boolean DEFAULT false NOT NULL,
	"createdAt" timestamp (3) DEFAULT now() NOT NULL,
	"updatedAt" timestamp (3) NOT NULL,
	CONSTRAINT "TaxPoolYear_pool_check" CHECK ("TaxPoolYear"."pool" in ('A','B','C','D'))
);
--> statement-breakpoint
ALTER TABLE "PurchaseDocumentTerm" ADD COLUMN "capitalisedAmount" numeric(18, 6) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "DepreciationRun" ADD CONSTRAINT "DepreciationRun_companyId_Company_id_fk" FOREIGN KEY ("companyId") REFERENCES "public"."Company"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "DepreciationRun" ADD CONSTRAINT "DepreciationRun_branchId_Branch_id_fk" FOREIGN KEY ("branchId") REFERENCES "public"."Branch"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "DepreciationRun" ADD CONSTRAINT "DepreciationRun_voucherId_JournalVoucher_id_fk" FOREIGN KEY ("voucherId") REFERENCES "public"."JournalVoucher"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "DepreciationRun" ADD CONSTRAINT "DepreciationRun_reversalVoucherId_JournalVoucher_id_fk" FOREIGN KEY ("reversalVoucherId") REFERENCES "public"."JournalVoucher"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "DepreciationRun" ADD CONSTRAINT "DepreciationRun_createdBy_User_id_fk" FOREIGN KEY ("createdBy") REFERENCES "public"."User"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "DepreciationRunLine" ADD CONSTRAINT "DepreciationRunLine_runId_DepreciationRun_id_fk" FOREIGN KEY ("runId") REFERENCES "public"."DepreciationRun"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "DepreciationRunLine" ADD CONSTRAINT "DepreciationRunLine_assetId_FixedAsset_id_fk" FOREIGN KEY ("assetId") REFERENCES "public"."FixedAsset"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "FixedAsset" ADD CONSTRAINT "FixedAsset_companyId_Company_id_fk" FOREIGN KEY ("companyId") REFERENCES "public"."Company"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "FixedAsset" ADD CONSTRAINT "FixedAsset_branchId_Branch_id_fk" FOREIGN KEY ("branchId") REFERENCES "public"."Branch"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "FixedAsset" ADD CONSTRAINT "FixedAsset_productId_Product_id_fk" FOREIGN KEY ("productId") REFERENCES "public"."Product"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "FixedAsset" ADD CONSTRAINT "FixedAsset_purchaseBillLineId_PurchaseBillLine_id_fk" FOREIGN KEY ("purchaseBillLineId") REFERENCES "public"."PurchaseBillLine"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "FixedAsset" ADD CONSTRAINT "FixedAsset_assetGLId_GeneralLedger_id_fk" FOREIGN KEY ("assetGLId") REFERENCES "public"."GeneralLedger"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "FixedAsset" ADD CONSTRAINT "FixedAsset_accumulatedGLId_GeneralLedger_id_fk" FOREIGN KEY ("accumulatedGLId") REFERENCES "public"."GeneralLedger"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "FixedAsset" ADD CONSTRAINT "FixedAsset_expenseGLId_GeneralLedger_id_fk" FOREIGN KEY ("expenseGLId") REFERENCES "public"."GeneralLedger"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "FixedAsset" ADD CONSTRAINT "FixedAsset_createdBy_User_id_fk" FOREIGN KEY ("createdBy") REFERENCES "public"."User"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "TaxPoolYear" ADD CONSTRAINT "TaxPoolYear_companyId_Company_id_fk" FOREIGN KEY ("companyId") REFERENCES "public"."Company"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "DepreciationRun_branch_idx" ON "DepreciationRun" USING btree ("companyId","branchId");--> statement-breakpoint
CREATE INDEX "DepreciationRunLine_run_idx" ON "DepreciationRunLine" USING btree ("runId");--> statement-breakpoint
CREATE INDEX "DepreciationRunLine_asset_idx" ON "DepreciationRunLine" USING btree ("assetId");--> statement-breakpoint
CREATE UNIQUE INDEX "FixedAsset_companyId_code_key" ON "FixedAsset" USING btree ("companyId","code");--> statement-breakpoint
CREATE INDEX "FixedAsset_branch_idx" ON "FixedAsset" USING btree ("companyId","branchId","pool");--> statement-breakpoint
CREATE UNIQUE INDEX "TaxPoolYear_companyId_fy_pool_key" ON "TaxPoolYear" USING btree ("companyId","fy","pool");
--> statement-breakpoint
INSERT INTO "namo"."company_source" (tbl, ord, via_col, via_tbl) VALUES ('FixedAsset', 1, NULL, NULL), ('TaxPoolYear', 1, NULL, NULL), ('DepreciationRun', 1, NULL, NULL), ('DepreciationRunLine', 1, 'runId', 'DepreciationRun');
--> statement-breakpoint
INSERT INTO "namo"."company_link" (tbl, col, link_tbl) VALUES
  ('FixedAsset', 'branchId', 'Branch'),
  ('FixedAsset', 'productId', 'Product'),
  ('FixedAsset', 'purchaseBillLineId', 'PurchaseBillLine'),
  ('FixedAsset', 'assetGLId', 'GeneralLedger'),
  ('FixedAsset', 'accumulatedGLId', 'GeneralLedger'),
  ('FixedAsset', 'expenseGLId', 'GeneralLedger'),
  ('DepreciationRun', 'branchId', 'Branch'),
  ('DepreciationRun', 'voucherId', 'JournalVoucher'),
  ('DepreciationRun', 'reversalVoucherId', 'JournalVoucher'),
  ('DepreciationRunLine', 'runId', 'DepreciationRun'),
  ('DepreciationRunLine', 'assetId', 'FixedAsset');
--> statement-breakpoint
CREATE TRIGGER namo_company_consistency BEFORE INSERT OR UPDATE OF "companyId", "branchId", "productId", "purchaseBillLineId", "assetGLId", "accumulatedGLId", "expenseGLId" ON public."FixedAsset"
  FOR EACH ROW EXECUTE FUNCTION "namo"."enforce_company"();
--> statement-breakpoint
CREATE TRIGGER "Audit_trail" AFTER INSERT OR UPDATE OR DELETE ON public."FixedAsset"
  FOR EACH ROW EXECUTE FUNCTION "namo"."audit_row"();
--> statement-breakpoint
CREATE TRIGGER namo_company_consistency BEFORE INSERT OR UPDATE OF "companyId" ON public."TaxPoolYear"
  FOR EACH ROW EXECUTE FUNCTION "namo"."enforce_company"();
--> statement-breakpoint
CREATE TRIGGER "Audit_trail" AFTER INSERT OR UPDATE OR DELETE ON public."TaxPoolYear"
  FOR EACH ROW EXECUTE FUNCTION "namo"."audit_row"();
--> statement-breakpoint
CREATE TRIGGER namo_company_consistency BEFORE INSERT OR UPDATE OF "companyId", "branchId", "voucherId", "reversalVoucherId" ON public."DepreciationRun"
  FOR EACH ROW EXECUTE FUNCTION "namo"."enforce_company"();
--> statement-breakpoint
CREATE TRIGGER "Audit_trail" AFTER INSERT OR UPDATE OR DELETE ON public."DepreciationRun"
  FOR EACH ROW EXECUTE FUNCTION "namo"."audit_row"();
--> statement-breakpoint
CREATE TRIGGER namo_company_consistency BEFORE INSERT OR UPDATE OF "runId", "assetId" ON public."DepreciationRunLine"
  FOR EACH ROW EXECUTE FUNCTION "namo"."enforce_company"();
--> statement-breakpoint
CREATE TRIGGER "Audit_trail" AFTER INSERT OR UPDATE OR DELETE ON public."DepreciationRunLine"
  FOR EACH ROW EXECUTE FUNCTION "namo"."audit_row"();
