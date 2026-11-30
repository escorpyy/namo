ALTER TYPE "public"."StockSourceType" ADD VALUE 'SALES_RETURN';--> statement-breakpoint
ALTER TYPE "public"."StockSourceType" ADD VALUE 'PURCHASE_RETURN';--> statement-breakpoint
CREATE TABLE "ReturnNote" (
	"id" serial PRIMARY KEY NOT NULL,
	"companyId" integer NOT NULL,
	"branchId" integer NOT NULL,
	"kind" varchar(8) NOT NULL,
	"noteNumber" varchar(30) NOT NULL,
	"noteDate" date NOT NULL,
	"fiscalYear" varchar(15) NOT NULL,
	"partyGLId" integer NOT NULL,
	"subLedgerId" integer,
	"agentId" integer,
	"salesInvoiceId" integer,
	"referenceNo" varchar(40),
	"referenceDate" date,
	"partyNoteNo" varchar(30),
	"reason" varchar(200),
	"basicAmount" numeric(18, 6) NOT NULL,
	"termAmount" numeric(18, 6) NOT NULL,
	"totalAmount" numeric(18, 6) NOT NULL,
	"journalVoucherId" integer NOT NULL,
	"reversalVoucherId" integer,
	"reversedAt" timestamp (3),
	"createdBy" integer,
	"createdAt" timestamp (3) DEFAULT now() NOT NULL,
	CONSTRAINT "ReturnNote_kind_check" CHECK ("ReturnNote"."kind" IN ('SALES', 'PURCHASE')),
	CONSTRAINT "ReturnNote_invoice_check" CHECK ("ReturnNote"."salesInvoiceId" IS NULL OR "ReturnNote"."kind" = 'SALES'),
	CONSTRAINT "ReturnNote_total_check" CHECK ("ReturnNote"."totalAmount" > 0),
	CONSTRAINT "ReturnNote_reversal_check" CHECK (("ReturnNote"."reversedAt" IS NULL) = ("ReturnNote"."reversalVoucherId" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "ReturnNoteLine" (
	"id" serial PRIMARY KEY NOT NULL,
	"returnNoteId" integer NOT NULL,
	"lineNumber" integer NOT NULL,
	"productId" integer NOT NULL,
	"unitId" integer NOT NULL,
	"qty" numeric(18, 6) NOT NULL,
	"rate" numeric(18, 6) NOT NULL,
	"basicAmount" numeric(18, 6) NOT NULL,
	"locationId" integer,
	"batchNo" varchar(50),
	"expiryDate" date,
	"salesInvoiceLineId" integer,
	CONSTRAINT "ReturnNoteLine_amounts_check" CHECK ("ReturnNoteLine"."qty" > 0 AND "ReturnNoteLine"."rate" >= 0 AND "ReturnNoteLine"."basicAmount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "ReturnNoteTerm" (
	"id" serial PRIMARY KEY NOT NULL,
	"returnNoteId" integer NOT NULL,
	"returnNoteLineId" integer,
	"termName" varchar(100) NOT NULL,
	"sequence" integer NOT NULL,
	"nature" varchar(10) NOT NULL,
	"generalLedgerId" integer NOT NULL,
	"rate" numeric(18, 6),
	"amount" numeric(18, 6) NOT NULL,
	CONSTRAINT "ReturnNoteTerm_nature_check" CHECK ("ReturnNoteTerm"."nature" IN ('ADDITIVE', 'DEDUCTIVE'))
);
--> statement-breakpoint
ALTER TABLE "ReturnNote" ADD CONSTRAINT "ReturnNote_companyId_Company_id_fk" FOREIGN KEY ("companyId") REFERENCES "public"."Company"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ReturnNote" ADD CONSTRAINT "ReturnNote_branchId_Branch_id_fk" FOREIGN KEY ("branchId") REFERENCES "public"."Branch"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ReturnNote" ADD CONSTRAINT "ReturnNote_partyGLId_GeneralLedger_id_fk" FOREIGN KEY ("partyGLId") REFERENCES "public"."GeneralLedger"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ReturnNote" ADD CONSTRAINT "ReturnNote_subLedgerId_SubLedger_id_fk" FOREIGN KEY ("subLedgerId") REFERENCES "public"."SubLedger"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ReturnNote" ADD CONSTRAINT "ReturnNote_agentId_Agent_id_fk" FOREIGN KEY ("agentId") REFERENCES "public"."Agent"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ReturnNote" ADD CONSTRAINT "ReturnNote_salesInvoiceId_SalesInvoice_id_fk" FOREIGN KEY ("salesInvoiceId") REFERENCES "public"."SalesInvoice"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ReturnNote" ADD CONSTRAINT "ReturnNote_journalVoucherId_JournalVoucher_id_fk" FOREIGN KEY ("journalVoucherId") REFERENCES "public"."JournalVoucher"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ReturnNote" ADD CONSTRAINT "ReturnNote_reversalVoucherId_JournalVoucher_id_fk" FOREIGN KEY ("reversalVoucherId") REFERENCES "public"."JournalVoucher"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ReturnNote" ADD CONSTRAINT "ReturnNote_createdBy_User_id_fk" FOREIGN KEY ("createdBy") REFERENCES "public"."User"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ReturnNoteLine" ADD CONSTRAINT "ReturnNoteLine_returnNoteId_ReturnNote_id_fk" FOREIGN KEY ("returnNoteId") REFERENCES "public"."ReturnNote"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ReturnNoteLine" ADD CONSTRAINT "ReturnNoteLine_productId_Product_id_fk" FOREIGN KEY ("productId") REFERENCES "public"."Product"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ReturnNoteLine" ADD CONSTRAINT "ReturnNoteLine_unitId_ProductUnit_id_fk" FOREIGN KEY ("unitId") REFERENCES "public"."ProductUnit"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ReturnNoteLine" ADD CONSTRAINT "ReturnNoteLine_locationId_Location_id_fk" FOREIGN KEY ("locationId") REFERENCES "public"."Location"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ReturnNoteLine" ADD CONSTRAINT "ReturnNoteLine_salesInvoiceLineId_SalesInvoiceLine_id_fk" FOREIGN KEY ("salesInvoiceLineId") REFERENCES "public"."SalesInvoiceLine"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ReturnNoteTerm" ADD CONSTRAINT "ReturnNoteTerm_returnNoteId_ReturnNote_id_fk" FOREIGN KEY ("returnNoteId") REFERENCES "public"."ReturnNote"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ReturnNoteTerm" ADD CONSTRAINT "ReturnNoteTerm_returnNoteLineId_ReturnNoteLine_id_fk" FOREIGN KEY ("returnNoteLineId") REFERENCES "public"."ReturnNoteLine"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ReturnNoteTerm" ADD CONSTRAINT "ReturnNoteTerm_generalLedgerId_GeneralLedger_id_fk" FOREIGN KEY ("generalLedgerId") REFERENCES "public"."GeneralLedger"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ReturnNote_number_key" ON "ReturnNote" USING btree ("branchId","fiscalYear","kind","noteNumber");--> statement-breakpoint
CREATE INDEX "ReturnNote_companyId_idx" ON "ReturnNote" USING btree ("companyId");--> statement-breakpoint
CREATE INDEX "ReturnNote_salesInvoiceId_idx" ON "ReturnNote" USING btree ("salesInvoiceId");--> statement-breakpoint
CREATE INDEX "ReturnNote_journalVoucherId_idx" ON "ReturnNote" USING btree ("journalVoucherId");--> statement-breakpoint
CREATE UNIQUE INDEX "ReturnNoteLine_number_key" ON "ReturnNoteLine" USING btree ("returnNoteId","lineNumber");--> statement-breakpoint
CREATE INDEX "ReturnNoteLine_salesInvoiceLineId_idx" ON "ReturnNoteLine" USING btree ("salesInvoiceLineId");--> statement-breakpoint
CREATE INDEX "ReturnNoteTerm_returnNoteId_idx" ON "ReturnNoteTerm" USING btree ("returnNoteId");
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "namo"."document_date"(p_tbl text, p_row jsonb) RETURNS date
LANGUAGE plpgsql
AS $fn$
DECLARE d date;
BEGIN
  IF p_row IS NULL THEN RETURN NULL; END IF;
  IF p_tbl IN ('JournalVoucher', 'CashBankVoucher') THEN
    RETURN (p_row ->> 'voucherDate')::date;
  ELSIF p_tbl = 'PurchaseBill' THEN
    RETURN (p_row ->> 'invoiceDate')::date;
  ELSIF p_tbl = 'SalesInvoice' THEN
    RETURN (p_row ->> 'invoiceDate')::date;
  ELSIF p_tbl = 'JournalVoucherLine' THEN
    SELECT v."voucherDate" INTO d FROM public."JournalVoucher" v WHERE v.id = (p_row ->> 'journalVoucherId')::integer;
  ELSIF p_tbl = 'CashBankVoucherLine' THEN
    SELECT v."voucherDate" INTO d FROM public."CashBankVoucher" v WHERE v.id = (p_row ->> 'cashBankVoucherId')::integer;
  ELSIF p_tbl IN ('PurchaseBillLine', 'PurchaseBillImportDetail') THEN
    SELECT b."invoiceDate" INTO d FROM public."PurchaseBill" b WHERE b.id = (p_row ->> 'purchaseBillId')::integer;
  ELSIF p_tbl = 'AdvanceApplication' THEN
    d := (p_row ->> 'appliedDate')::date;
  ELSIF p_tbl = 'BillSettlement' THEN
    IF (p_row ->> 'cashBankVoucherId') IS NOT NULL THEN
      SELECT v."voucherDate" INTO d FROM public."CashBankVoucher" v WHERE v.id = (p_row ->> 'cashBankVoucherId')::integer;
    ELSE
      SELECT v."voucherDate" INTO d FROM public."JournalVoucher" v WHERE v.id = (p_row ->> 'journalVoucherId')::integer;
    END IF;
  ELSIF p_tbl = 'SalesInvoiceLine' THEN
    SELECT i."invoiceDate" INTO d FROM public."SalesInvoice" i WHERE i.id = (p_row ->> 'salesInvoiceId')::integer;
  ELSIF p_tbl = 'PurchaseDocumentTerm' THEN
    IF p_row ->> 'documentType' = 'PURCHASE_BILL' THEN
      SELECT b."invoiceDate" INTO d FROM public."PurchaseBill" b WHERE b.id = (p_row ->> 'documentId')::integer;
    END IF;
  ELSIF p_tbl = 'SalesDocumentTerm' THEN
    IF p_row ->> 'documentType' = 'SALES_INVOICE' THEN
      SELECT i."invoiceDate" INTO d FROM public."SalesInvoice" i WHERE i.id = (p_row ->> 'documentId')::integer;
    END IF;
  ELSIF p_tbl = 'PurchaseDocumentTermAllocation' THEN
    SELECT b."invoiceDate" INTO d
      FROM public."PurchaseDocumentTerm" t JOIN public."PurchaseBill" b ON b.id = t."documentId"
     WHERE t.id = (p_row ->> 'documentTermId')::integer AND t."documentType" = 'PURCHASE_BILL';
  ELSIF p_tbl = 'PurchaseImportAssessment' THEN
    RETURN (p_row ->> 'assessmentDate')::date;
  ELSIF p_tbl IN ('PurchaseImportAssessmentTerm', 'PurchaseImportAssessmentAllocation', 'PurchaseImportAssessmentLine') THEN
    SELECT a."assessmentDate" INTO d FROM public."PurchaseImportAssessment" a WHERE a.id = (p_row ->> 'assessmentId')::integer;
  ELSIF p_tbl = 'ReturnNote' THEN
    RETURN (p_row ->> 'noteDate')::date;
  ELSIF p_tbl IN ('ReturnNoteLine', 'ReturnNoteTerm') THEN
    SELECT r."noteDate" INTO d FROM public."ReturnNote" r WHERE r.id = (p_row ->> 'returnNoteId')::integer;
  ELSE
    RAISE EXCEPTION 'namo.document_date is not set up for table %', p_tbl;
  END IF;
  RETURN d;
END
$fn$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "namo"."locked_by"(p_tbl text, p_old jsonb, p_new jsonb) RETURNS date
LANGUAGE plpgsql
AS $fn$
DECLARE co integer; ld date; d_old date; d_new date;
BEGIN
  IF p_tbl <> ALL (ARRAY['CashBankVoucher', 'CashBankVoucherLine', 'JournalVoucher', 'JournalVoucherLine',
                         'PurchaseBill', 'PurchaseBillImportDetail', 'PurchaseBillLine', 'PurchaseDocumentTerm', 'PurchaseDocumentTermAllocation',
                         'PurchaseImportAssessment', 'PurchaseImportAssessmentTerm', 'PurchaseImportAssessmentAllocation', 'PurchaseImportAssessmentLine',
                         'SalesInvoice', 'SalesInvoiceLine', 'SalesDocumentTerm', 'BillSettlement', 'AdvanceApplication',
                         'ReturnNote', 'ReturnNoteLine', 'ReturnNoteTerm']) THEN
    RETURN NULL;
  END IF;
  IF p_old IS NOT NULL AND p_new IS NOT NULL AND p_old = p_new THEN RETURN NULL; END IF;
  IF p_tbl = 'PurchaseBillLine' AND p_old IS NOT NULL AND p_new IS NOT NULL
     AND (p_new - ARRAY['allocatedTermAmount', 'landedAmount', 'landedRate'])
       = (p_old - ARRAY['allocatedTermAmount', 'landedAmount', 'landedRate']) THEN RETURN NULL; END IF;
  -- reversing a note leaves it as it was; the date that must be open is the reversal voucher's own, which is checked on the voucher
  IF p_tbl = 'ReturnNote' AND p_old IS NOT NULL AND p_new IS NOT NULL
     AND (p_new - ARRAY['reversedAt', 'reversalVoucherId']) = (p_old - ARRAY['reversedAt', 'reversalVoucherId']) THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT 1 FROM public."CompanyLock" WHERE "lockDate" IS NOT NULL) THEN RETURN NULL; END IF;
  co := "namo"."company_of"(p_tbl, coalesce(p_new, p_old));
  IF co IS NULL THEN RETURN NULL; END IF;
  SELECT l."lockDate" INTO ld FROM public."CompanyLock" l WHERE l."companyId" = co;
  IF ld IS NULL THEN RETURN NULL; END IF;
  d_old := "namo"."document_date"(p_tbl, p_old);
  d_new := "namo"."document_date"(p_tbl, p_new);
  IF (d_old IS NOT NULL AND d_old <= ld) OR (d_new IS NOT NULL AND d_new <= ld) THEN RETURN ld; END IF;
  RETURN NULL;
END
$fn$;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ReturnNote', 'ReturnNoteLine', 'ReturnNoteTerm'] LOOP
    EXECUTE format('CREATE TRIGGER "Audit_lock" BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION "namo"."enforce_lock_date"()', t);
    EXECUTE format('CREATE TRIGGER "Audit_trail" AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION "namo"."audit_row"()', t);
  END LOOP;
END
$$;
--> statement-breakpoint
-- Tenant consistency: a note, its lines and terms, and everything they point at belong to one company.
INSERT INTO "namo"."company_source" (tbl, ord, via_col, via_tbl) VALUES
  ('ReturnNote', 1, NULL, NULL),
  ('ReturnNoteLine', 1, 'returnNoteId', 'ReturnNote'),
  ('ReturnNoteTerm', 1, 'returnNoteId', 'ReturnNote');
--> statement-breakpoint
INSERT INTO "namo"."company_link" (tbl, col, link_tbl) VALUES
  ('ReturnNote', 'branchId', 'Branch'),
  ('ReturnNote', 'partyGLId', 'GeneralLedger'),
  ('ReturnNote', 'subLedgerId', 'SubLedger'),
  ('ReturnNote', 'agentId', 'Agent'),
  ('ReturnNote', 'salesInvoiceId', 'SalesInvoice'),
  ('ReturnNote', 'journalVoucherId', 'JournalVoucher'),
  ('ReturnNote', 'reversalVoucherId', 'JournalVoucher'),
  ('ReturnNoteLine', 'productId', 'Product'),
  ('ReturnNoteLine', 'unitId', 'ProductUnit'),
  ('ReturnNoteLine', 'locationId', 'Location'),
  ('ReturnNoteLine', 'salesInvoiceLineId', 'SalesInvoiceLine'),
  ('ReturnNoteTerm', 'returnNoteLineId', 'ReturnNoteLine'),
  ('ReturnNoteTerm', 'generalLedgerId', 'GeneralLedger');
--> statement-breakpoint
CREATE TRIGGER namo_company_consistency BEFORE INSERT OR UPDATE OF "companyId", "branchId", "partyGLId", "subLedgerId", "agentId", "salesInvoiceId", "journalVoucherId", "reversalVoucherId" ON public."ReturnNote" FOR EACH ROW EXECUTE FUNCTION "namo"."enforce_company"();
--> statement-breakpoint
CREATE TRIGGER namo_company_consistency BEFORE INSERT OR UPDATE OF "returnNoteId", "productId", "unitId", "locationId", "salesInvoiceLineId" ON public."ReturnNoteLine" FOR EACH ROW EXECUTE FUNCTION "namo"."enforce_company"();
--> statement-breakpoint
CREATE TRIGGER namo_company_consistency BEFORE INSERT OR UPDATE OF "returnNoteId", "returnNoteLineId", "generalLedgerId" ON public."ReturnNoteTerm" FOR EACH ROW EXECUTE FUNCTION "namo"."enforce_company"();
--> statement-breakpoint
-- A note is posted when it is made. It is never edited or deleted; the one change allowed is marking it reversed, once.
CREATE FUNCTION "namo"."return_note_guard"() RETURNS trigger
LANGUAGE plpgsql
AS $fn$
BEGIN
  IF TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'ReturnNote' THEN
    -- agentId / createdBy may be emptied when that agent or user is deleted
    IF (to_jsonb(NEW) - ARRAY['reversedAt', 'reversalVoucherId', 'agentId', 'createdBy']) = (to_jsonb(OLD) - ARRAY['reversedAt', 'reversalVoucherId', 'agentId', 'createdBy'])
       AND (NEW."agentId" IS NULL OR NEW."agentId" IS NOT DISTINCT FROM OLD."agentId")
       AND (OLD."reversedAt" IS NULL OR (NEW."reversedAt" = OLD."reversedAt" AND NEW."reversalVoucherId" = OLD."reversalVoucherId")) THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'A posted return cannot be changed or deleted; reverse it instead (%).', TG_TABLE_NAME USING ERRCODE = 'check_violation';
END
$fn$;
--> statement-breakpoint
CREATE TRIGGER "Return_note_guard" BEFORE UPDATE OR DELETE ON public."ReturnNote" FOR EACH ROW EXECUTE FUNCTION "namo"."return_note_guard"();
--> statement-breakpoint
CREATE TRIGGER "Return_note_guard" BEFORE UPDATE OR DELETE ON public."ReturnNoteLine" FOR EACH ROW EXECUTE FUNCTION "namo"."return_note_guard"();
--> statement-breakpoint
CREATE TRIGGER "Return_note_guard" BEFORE UPDATE OR DELETE ON public."ReturnNoteTerm" FOR EACH ROW EXECUTE FUNCTION "namo"."return_note_guard"();
