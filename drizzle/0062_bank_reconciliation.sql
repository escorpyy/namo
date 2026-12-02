-- Dedicated bank reconciliation records. Vouchers and their posting workflows remain unchanged.
CREATE TABLE "BankReconciliation" (
  "id" serial PRIMARY KEY NOT NULL,
  "companyId" integer NOT NULL,
  "branchId" integer NOT NULL,
  "fiscalYearId" integer NOT NULL,
  "fiscalYear" varchar(15) NOT NULL,
  "generalLedgerId" integer NOT NULL,
  "statementDate" date NOT NULL,
  "beginningBalance" numeric(18,6) NOT NULL,
  "adjustedBalance" numeric(18,6) NOT NULL,
  "statementEndingBalance" numeric(18,6) NOT NULL,
  "difference" numeric(18,6) NOT NULL,
  "status" varchar(16) DEFAULT 'IN_PROGRESS' NOT NULL,
  "createdBy" integer,
  "updatedBy" integer,
  "createdAt" timestamp(3) DEFAULT now() NOT NULL,
  "updatedAt" timestamp(3) NOT NULL,
  CONSTRAINT "BankReconciliation_status_check" CHECK ("status" in ('IN_PROGRESS','RECONCILED'))
);
--> statement-breakpoint
CREATE TABLE "BankReconciliationMatch" (
  "id" serial PRIMARY KEY NOT NULL,
  "bankReconciliationId" integer NOT NULL,
  "sourceType" varchar(16) NOT NULL,
  "sourceLineId" integer NOT NULL,
  "createdAt" timestamp(3) DEFAULT now() NOT NULL,
  CONSTRAINT "BankReconciliationMatch_sourceType_check" CHECK ("sourceType" in ('JOURNAL','CASH_BANK'))
);
--> statement-breakpoint
ALTER TABLE "BankReconciliation" ADD CONSTRAINT "BankReconciliation_companyId_Company_id_fk" FOREIGN KEY ("companyId") REFERENCES "public"."Company"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "BankReconciliation" ADD CONSTRAINT "BankReconciliation_branchId_Branch_id_fk" FOREIGN KEY ("branchId") REFERENCES "public"."Branch"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "BankReconciliation" ADD CONSTRAINT "BankReconciliation_fiscalYearId_FiscalYear_id_fk" FOREIGN KEY ("fiscalYearId") REFERENCES "public"."FiscalYear"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "BankReconciliation" ADD CONSTRAINT "BankReconciliation_generalLedgerId_GeneralLedger_id_fk" FOREIGN KEY ("generalLedgerId") REFERENCES "public"."GeneralLedger"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "BankReconciliation" ADD CONSTRAINT "BankReconciliation_createdBy_User_id_fk" FOREIGN KEY ("createdBy") REFERENCES "public"."User"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "BankReconciliation" ADD CONSTRAINT "BankReconciliation_updatedBy_User_id_fk" FOREIGN KEY ("updatedBy") REFERENCES "public"."User"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "BankReconciliationMatch" ADD CONSTRAINT "BankReconciliationMatch_bankReconciliationId_BankReconciliation_id_fk" FOREIGN KEY ("bankReconciliationId") REFERENCES "public"."BankReconciliation"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "BankReconciliation_scope_statementDate_key" ON "BankReconciliation" USING btree ("companyId","branchId","fiscalYearId","generalLedgerId","statementDate");
--> statement-breakpoint
CREATE INDEX "BankReconciliation_scope_status_date_idx" ON "BankReconciliation" USING btree ("companyId","branchId","fiscalYearId","generalLedgerId","status","statementDate");
--> statement-breakpoint
CREATE UNIQUE INDEX "BankReconciliationMatch_source_key" ON "BankReconciliationMatch" USING btree ("sourceType","sourceLineId");
--> statement-breakpoint
CREATE UNIQUE INDEX "BankReconciliationMatch_session_source_key" ON "BankReconciliationMatch" USING btree ("bankReconciliationId","sourceType","sourceLineId");
--> statement-breakpoint
CREATE INDEX "BankReconciliationMatch_session_idx" ON "BankReconciliationMatch" USING btree ("bankReconciliationId");
--> statement-breakpoint
-- Register the records with the existing generic tenant-consistency engine. Match rows derive their tenant from the session.
INSERT INTO "namo"."company_source" (tbl, ord, via_col, via_tbl) VALUES
  ('BankReconciliation', 1, NULL, NULL),
  ('BankReconciliationMatch', 1, 'bankReconciliationId', 'BankReconciliation');
--> statement-breakpoint
INSERT INTO "namo"."company_link" (tbl, col, link_tbl) VALUES
  ('BankReconciliation', 'branchId', 'Branch'),
  ('BankReconciliation', 'fiscalYearId', 'FiscalYear'),
  ('BankReconciliation', 'generalLedgerId', 'GeneralLedger'),
  ('BankReconciliationMatch', 'bankReconciliationId', 'BankReconciliation');
--> statement-breakpoint
CREATE TRIGGER namo_company_consistency BEFORE INSERT OR UPDATE OF "companyId", "branchId", "fiscalYearId", "generalLedgerId" ON public."BankReconciliation"
  FOR EACH ROW EXECUTE FUNCTION "namo"."enforce_company"();
--> statement-breakpoint
CREATE TRIGGER namo_company_consistency BEFORE INSERT OR UPDATE OF "bankReconciliationId" ON public."BankReconciliationMatch"
  FOR EACH ROW EXECUTE FUNCTION "namo"."enforce_company"();
--> statement-breakpoint
-- The session guard enforces scope and date rules even for callers outside this API.
CREATE FUNCTION "namo"."bank_reconciliation_session_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE fy record;
BEGIN
  SELECT f."companyId", f.code, f."startDate", f."endDate", f."isActive", f."isClosed"
    INTO fy FROM public."FiscalYear" f WHERE f.id = NEW."fiscalYearId" FOR SHARE;
  IF fy."companyId" IS DISTINCT FROM NEW."companyId" OR fy.code IS DISTINCT FROM NEW."fiscalYear" THEN
    RAISE EXCEPTION 'Fiscal year does not belong to this reconciliation company or its code does not match.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."statementDate" < fy."startDate" OR NEW."statementDate" > fy."endDate" THEN
    RAISE EXCEPTION 'Statement date must fall inside the selected fiscal year.' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT fy."isActive" OR fy."isClosed" THEN
    RAISE EXCEPTION 'Bank reconciliation requires an active, open fiscal year.' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public."Branch" b WHERE b.id = NEW."branchId" AND b."companyId" = NEW."companyId" AND b."isActive"
  ) THEN
    RAISE EXCEPTION 'Branch must be active and belong to the reconciliation company.' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public."GeneralLedger" g WHERE g.id = NEW."generalLedgerId" AND g."companyId" = NEW."companyId"
      AND g."isCashOrBank" AND NOT g."postsToCashBook" AND g."isActive"
  ) THEN
    RAISE EXCEPTION 'Select an active bank ledger that does not post to the cash book.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER "BankReconciliation_validate" BEFORE INSERT OR UPDATE ON public."BankReconciliation"
  FOR EACH ROW EXECUTE FUNCTION "namo"."bank_reconciliation_session_guard"();
--> statement-breakpoint
-- A match is valid only for a posted transaction line of this ledger/scope/date, after the prior completed statement.
-- FOR SHARE prevents the source voucher/line from being concurrently edited while the match is inserted.
CREATE FUNCTION "namo"."bank_reconciliation_match_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r record; previous_date date;
BEGIN
  SELECT br."companyId", br."branchId", br."fiscalYear", br."fiscalYearId", br."generalLedgerId", br."statementDate"
    INTO r FROM public."BankReconciliation" br WHERE br.id = NEW."bankReconciliationId" FOR SHARE;
  IF r."companyId" IS NULL THEN
    RAISE EXCEPTION 'Bank reconciliation session not found.' USING ERRCODE = 'foreign_key_violation';
  END IF;
  SELECT max(br."statementDate") INTO previous_date FROM public."BankReconciliation" br
   WHERE br."companyId" = r."companyId" AND br."branchId" = r."branchId" AND br."fiscalYearId" = r."fiscalYearId"
     AND br."generalLedgerId" = r."generalLedgerId" AND br.status = 'RECONCILED' AND br."statementDate" < r."statementDate";
  IF NEW."sourceType" = 'JOURNAL' THEN
    PERFORM 1 FROM public."JournalVoucherLine" l
      JOIN public."JournalVoucher" v ON v.id = l."journalVoucherId"
     WHERE l.id = NEW."sourceLineId" AND l."generalLedgerId" = r."generalLedgerId"
       AND v."companyId" = r."companyId" AND v."branchId" = r."branchId" AND v."fiscalYear" = r."fiscalYear"
       AND v."isPosted" AND v."voucherDate" <= r."statementDate"
       AND (previous_date IS NULL OR v."voucherDate" > previous_date)
       FOR SHARE OF l, v;
  ELSIF NEW."sourceType" = 'CASH_BANK' THEN
    PERFORM 1 FROM public."CashBankVoucherLine" l
      JOIN public."CashBankVoucher" v ON v.id = l."cashBankVoucherId"
     WHERE l.id = NEW."sourceLineId" AND l."generalLedgerId" = r."generalLedgerId"
       AND v."companyId" = r."companyId" AND v."branchId" = r."branchId" AND v."fiscalYear" = r."fiscalYear"
       AND v."isPosted" AND v."voucherDate" <= r."statementDate"
       AND (previous_date IS NULL OR v."voucherDate" > previous_date)
       FOR SHARE OF l, v;
  ELSE
    RAISE EXCEPTION 'Unknown bank reconciliation source type.' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Selected source line is not a posted line eligible for this bank reconciliation.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER "BankReconciliationMatch_validate" BEFORE INSERT OR UPDATE ON public."BankReconciliationMatch"
  FOR EACH ROW EXECUTE FUNCTION "namo"."bank_reconciliation_match_guard"();
--> statement-breakpoint
-- Reconciliation state is audited without changing the posted-voucher audit/period-lock rules.
CREATE TRIGGER "Audit_trail" AFTER INSERT OR UPDATE OR DELETE ON public."BankReconciliation"
  FOR EACH ROW EXECUTE FUNCTION "namo"."audit_row"();
--> statement-breakpoint
CREATE TRIGGER "Audit_trail" AFTER INSERT OR UPDATE OR DELETE ON public."BankReconciliationMatch"
  FOR EACH ROW EXECUTE FUNCTION "namo"."audit_row"();
