CREATE TABLE "FinancialNote" (
	"id" serial PRIMARY KEY NOT NULL,
	"companyId" integer NOT NULL,
	"branchId" integer NOT NULL,
	"kind" varchar(8) NOT NULL,
	"noteNumber" varchar(30) NOT NULL,
	"noteDate" date NOT NULL,
	"fiscalYear" varchar(15) NOT NULL,
	"partyGLId" integer NOT NULL,
	"subLedgerId" integer,
	"partyReferenceNo" varchar(40),
	"reason" varchar(200) NOT NULL,
	"totalAmount" numeric(18, 6) NOT NULL,
	"journalVoucherId" integer NOT NULL,
	"createdBy" integer,
	"createdAt" timestamp (3) DEFAULT now() NOT NULL,
	CONSTRAINT "FinancialNote_kind_check" CHECK ("FinancialNote"."kind" IN ('CREDIT', 'DEBIT')),
	CONSTRAINT "FinancialNote_total_check" CHECK ("FinancialNote"."totalAmount" > 0)
);
--> statement-breakpoint
ALTER TABLE "FinancialNote" ADD CONSTRAINT "FinancialNote_companyId_Company_id_fk" FOREIGN KEY ("companyId") REFERENCES "public"."Company"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "FinancialNote" ADD CONSTRAINT "FinancialNote_branchId_Branch_id_fk" FOREIGN KEY ("branchId") REFERENCES "public"."Branch"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "FinancialNote" ADD CONSTRAINT "FinancialNote_partyGLId_GeneralLedger_id_fk" FOREIGN KEY ("partyGLId") REFERENCES "public"."GeneralLedger"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "FinancialNote" ADD CONSTRAINT "FinancialNote_subLedgerId_SubLedger_id_fk" FOREIGN KEY ("subLedgerId") REFERENCES "public"."SubLedger"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "FinancialNote" ADD CONSTRAINT "FinancialNote_journalVoucherId_JournalVoucher_id_fk" FOREIGN KEY ("journalVoucherId") REFERENCES "public"."JournalVoucher"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "FinancialNote" ADD CONSTRAINT "FinancialNote_createdBy_User_id_fk" FOREIGN KEY ("createdBy") REFERENCES "public"."User"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "FinancialNote_number_key" ON "FinancialNote" USING btree ("branchId","fiscalYear","kind","noteNumber");--> statement-breakpoint
CREATE UNIQUE INDEX "FinancialNote_journalVoucher_key" ON "FinancialNote" USING btree ("journalVoucherId");--> statement-breakpoint
CREATE INDEX "FinancialNote_companyId_idx" ON "FinancialNote" USING btree ("companyId");--> statement-breakpoint
CREATE INDEX "FinancialNote_partyGLId_idx" ON "FinancialNote" USING btree ("partyGLId");
--> statement-breakpoint
-- FinancialNote is a posted financial adjustment, not an inventory return. Keep its references inside one tenant.
INSERT INTO "namo"."company_source" (tbl, ord, via_col, via_tbl) VALUES ('FinancialNote', 1, NULL, NULL);
--> statement-breakpoint
INSERT INTO "namo"."company_link" (tbl, col, link_tbl) VALUES
  ('FinancialNote', 'branchId', 'Branch'),
  ('FinancialNote', 'partyGLId', 'GeneralLedger'),
  ('FinancialNote', 'subLedgerId', 'SubLedger'),
  ('FinancialNote', 'journalVoucherId', 'JournalVoucher');
--> statement-breakpoint
CREATE TRIGGER namo_company_consistency BEFORE INSERT OR UPDATE OF "companyId", "branchId", "partyGLId", "subLedgerId", "journalVoucherId"
  ON public."FinancialNote" FOR EACH ROW EXECUTE FUNCTION "namo"."enforce_company"();
--> statement-breakpoint
-- Notes are posted on creation. Their date is checked against the company lock before the row can be inserted.
CREATE FUNCTION "namo"."financial_note_lock_guard"() RETURNS trigger
LANGUAGE plpgsql
AS $fn$
DECLARE ld date; override_company text; why text;
BEGIN
  IF TG_OP <> 'INSERT' THEN RETURN NEW; END IF;
  SELECT "lockDate" INTO ld FROM public."CompanyLock" WHERE "companyId" = NEW."companyId";
  IF ld IS NULL OR NEW."noteDate" > ld THEN RETURN NEW; END IF;
  override_company := coalesce(current_setting('namo.lock_override_company', true), '');
  why := btrim(coalesce(current_setting('namo.change_reason', true), ''));
  IF override_company = NEW."companyId"::text AND why <> '' THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'Financial note date % is on or before the company lock date %. A verified lock override and reason are required.', NEW."noteDate", ld USING ERRCODE = 'check_violation';
END
$fn$;
--> statement-breakpoint
CREATE TRIGGER "Financial_note_period_guard" BEFORE INSERT ON public."FinancialNote"
  FOR EACH ROW EXECUTE FUNCTION "namo"."financial_note_lock_guard"();
--> statement-breakpoint
CREATE FUNCTION "namo"."financial_note_guard"() RETURNS trigger
LANGUAGE plpgsql
AS $fn$
BEGIN
  IF TG_OP = 'UPDATE' AND (to_jsonb(NEW) - ARRAY['createdBy']) = (to_jsonb(OLD) - ARRAY['createdBy'])
     AND (NEW."createdBy" IS NULL OR NEW."createdBy" IS NOT DISTINCT FROM OLD."createdBy") THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'A posted financial note cannot be changed or deleted; reverse it instead.' USING ERRCODE = 'check_violation';
END
$fn$;
--> statement-breakpoint
CREATE TRIGGER "Financial_note_guard" BEFORE UPDATE OR DELETE ON public."FinancialNote"
  FOR EACH ROW EXECUTE FUNCTION "namo"."financial_note_guard"();
--> statement-breakpoint
CREATE TRIGGER "Audit_trail" AFTER INSERT OR UPDATE OR DELETE ON public."FinancialNote"
  FOR EACH ROW EXECUTE FUNCTION "namo"."audit_row"();
