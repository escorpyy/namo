CREATE TABLE "OpeningBill" (
	"id" serial PRIMARY KEY NOT NULL,
	"companyId" integer NOT NULL,
	"branchId" integer NOT NULL,
	"generalLedgerId" integer NOT NULL,
	"side" varchar(10) NOT NULL,
	"billNumber" varchar(30) NOT NULL,
	"billDate" date NOT NULL,
	"dueDate" date,
	"amount" numeric(18, 6) NOT NULL,
	"createdBy" integer,
	"createdAt" timestamp (3) DEFAULT now() NOT NULL,
	CONSTRAINT "OpeningBill_side_check" CHECK ("OpeningBill"."side" IN ('RECEIVABLE', 'PAYABLE')),
	CONSTRAINT "OpeningBill_amount_check" CHECK ("OpeningBill"."amount" > 0)
);
--> statement-breakpoint
ALTER TABLE "BillSettlement" DROP CONSTRAINT "BillSettlement_one_document_check";--> statement-breakpoint
ALTER TABLE "BillSettlement" ADD COLUMN "openingBillId" integer;--> statement-breakpoint
ALTER TABLE "OpeningBill" ADD CONSTRAINT "OpeningBill_companyId_Company_id_fk" FOREIGN KEY ("companyId") REFERENCES "public"."Company"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "OpeningBill" ADD CONSTRAINT "OpeningBill_branchId_Branch_id_fk" FOREIGN KEY ("branchId") REFERENCES "public"."Branch"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "OpeningBill" ADD CONSTRAINT "OpeningBill_generalLedgerId_GeneralLedger_id_fk" FOREIGN KEY ("generalLedgerId") REFERENCES "public"."GeneralLedger"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "OpeningBill" ADD CONSTRAINT "OpeningBill_createdBy_User_id_fk" FOREIGN KEY ("createdBy") REFERENCES "public"."User"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "OpeningBill_number_key" ON "OpeningBill" USING btree ("generalLedgerId","side","billNumber");--> statement-breakpoint
CREATE INDEX "OpeningBill_companyId_idx" ON "OpeningBill" USING btree ("companyId");--> statement-breakpoint
ALTER TABLE "BillSettlement" ADD CONSTRAINT "BillSettlement_openingBillId_OpeningBill_id_fk" FOREIGN KEY ("openingBillId") REFERENCES "public"."OpeningBill"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "BillSettlement_voucher_opening_key" ON "BillSettlement" USING btree ("cashBankVoucherId","openingBillId") WHERE "BillSettlement"."openingBillId" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "BillSettlement_journal_opening_key" ON "BillSettlement" USING btree ("journalVoucherId","openingBillId") WHERE "BillSettlement"."journalVoucherId" IS NOT NULL AND "BillSettlement"."openingBillId" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "BillSettlement_openingBillId_idx" ON "BillSettlement" USING btree ("openingBillId");--> statement-breakpoint
ALTER TABLE "BillSettlement" ADD CONSTRAINT "BillSettlement_one_document_check" CHECK (("BillSettlement"."salesInvoiceId" IS NOT NULL)::int + ("BillSettlement"."purchaseBillId" IS NOT NULL)::int + ("BillSettlement"."openingBillId" IS NOT NULL)::int = 1);

--> statement-breakpoint
CREATE TRIGGER "Audit_trail" AFTER INSERT OR UPDATE OR DELETE ON public."OpeningBill" FOR EACH ROW EXECUTE FUNCTION "namo"."audit_row"();
--> statement-breakpoint
-- Tenant consistency: the bill, its branch and ledger, and any settlement of it belong to one company.
INSERT INTO "namo"."company_source" (tbl, ord, via_col, via_tbl) VALUES ('OpeningBill', 1, NULL, NULL);
--> statement-breakpoint
INSERT INTO "namo"."company_link" (tbl, col, link_tbl) VALUES
  ('OpeningBill', 'branchId', 'Branch'),
  ('OpeningBill', 'generalLedgerId', 'GeneralLedger'),
  ('BillSettlement', 'openingBillId', 'OpeningBill');
--> statement-breakpoint
CREATE TRIGGER namo_company_consistency BEFORE INSERT OR UPDATE OF "companyId", "branchId", "generalLedgerId" ON public."OpeningBill" FOR EACH ROW EXECUTE FUNCTION "namo"."enforce_company"();
--> statement-breakpoint
DROP TRIGGER namo_company_consistency ON public."BillSettlement";
--> statement-breakpoint
CREATE TRIGGER namo_company_consistency BEFORE INSERT OR UPDATE OF "companyId", "cashBankVoucherId", "journalVoucherId", "salesInvoiceId", "purchaseBillId", "openingBillId" ON public."BillSettlement" FOR EACH ROW EXECUTE FUNCTION "namo"."enforce_company"();
--> statement-breakpoint
-- An opening bill is never edited (settlements depend on its amount); delete it and enter it again.
CREATE FUNCTION "namo"."opening_bill_guard"() RETURNS trigger
LANGUAGE plpgsql
AS $fn$
BEGIN
  -- createdBy may be emptied when that user is deleted
  IF (to_jsonb(NEW) - 'createdBy') = (to_jsonb(OLD) - 'createdBy') THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'An opening bill cannot be edited; delete it and enter it again (OpeningBill #%).', OLD.id USING ERRCODE = 'check_violation';
END
$fn$;
--> statement-breakpoint
CREATE TRIGGER "Opening_bill_guard" BEFORE UPDATE ON public."OpeningBill" FOR EACH ROW EXECUTE FUNCTION "namo"."opening_bill_guard"();
--> statement-breakpoint
-- An opening bill has no posting step, so only invoices / bills are checked for being posted.
CREATE OR REPLACE FUNCTION "namo"."bill_settlement_guard"() RETURNS trigger
LANGUAGE plpgsql
AS $fn$
DECLARE why text := nullif(btrim(coalesce(current_setting('namo.change_reason', true), '')), ''); v_posted boolean; d_posted boolean;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    IF OLD."cashBankVoucherId" IS NOT NULL THEN SELECT "isPosted" INTO v_posted FROM public."CashBankVoucher" WHERE id = OLD."cashBankVoucherId";
    ELSE SELECT "isPosted" INTO v_posted FROM public."JournalVoucher" WHERE id = OLD."journalVoucherId"; END IF;
    IF coalesce(v_posted, false) AND why IS NULL THEN
      RAISE EXCEPTION 'A reason is required to change the settlements of a posted voucher (BillSettlement #%).', OLD.id USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    IF NEW."cashBankVoucherId" IS NOT NULL THEN SELECT "isPosted" INTO v_posted FROM public."CashBankVoucher" WHERE id = NEW."cashBankVoucherId";
    ELSE SELECT "isPosted" INTO v_posted FROM public."JournalVoucher" WHERE id = NEW."journalVoucherId"; END IF;
    IF coalesce(v_posted, false) AND why IS NULL THEN
      RAISE EXCEPTION 'A reason is required to add settlements to a posted voucher (BillSettlement #%).', NEW.id USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."openingBillId" IS NOT NULL THEN
      d_posted := true;
    ELSIF NEW."salesInvoiceId" IS NOT NULL THEN
      SELECT "isPosted" INTO d_posted FROM public."SalesInvoice" WHERE id = NEW."salesInvoiceId";
    ELSE
      SELECT "isPosted" INTO d_posted FROM public."PurchaseBill" WHERE id = NEW."purchaseBillId";
    END IF;
    IF NOT coalesce(d_posted, false) THEN
      RAISE EXCEPTION 'Only a posted invoice or bill can be settled.' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END
$fn$;
