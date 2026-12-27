ALTER TABLE "BankSetting" ADD COLUMN "feeLedgerId" integer;--> statement-breakpoint
ALTER TABLE "Cheque" ADD COLUMN "voucherId" integer;--> statement-breakpoint
ALTER TABLE "Cheque" ADD COLUMN "followUp" varchar(100) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "Cheque" ADD COLUMN "nextFollowUpDate" date;--> statement-breakpoint
ALTER TABLE "BankSetting" ADD CONSTRAINT "BankSetting_feeLedgerId_GeneralLedger_id_fk" FOREIGN KEY ("feeLedgerId") REFERENCES "public"."GeneralLedger"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "Cheque" ADD CONSTRAINT "Cheque_voucherId_CashBankVoucher_id_fk" FOREIGN KEY ("voucherId") REFERENCES "public"."CashBankVoucher"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
INSERT INTO "namo"."company_link" (tbl, col, link_tbl) VALUES ('Cheque', 'voucherId', 'CashBankVoucher'), ('BankSetting', 'feeLedgerId', 'GeneralLedger');
--> statement-breakpoint
DROP TRIGGER namo_company_consistency ON public."Cheque";
--> statement-breakpoint
CREATE TRIGGER namo_company_consistency BEFORE INSERT OR UPDATE OF "companyId", "branchId", "partyId", "bankLedgerId", "agentId", "voucherId" ON public."Cheque"
  FOR EACH ROW EXECUTE FUNCTION "namo"."enforce_company"();
--> statement-breakpoint
DROP TRIGGER namo_company_consistency ON public."BankSetting";
--> statement-breakpoint
CREATE TRIGGER namo_company_consistency BEFORE INSERT OR UPDATE OF "companyId", "bankLedgerId", "feeLedgerId" ON public."BankSetting"
  FOR EACH ROW EXECUTE FUNCTION "namo"."enforce_company"();
