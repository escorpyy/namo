ALTER TABLE "Cheque" ADD COLUMN "refNo" varchar(30) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "Cheque" ADD COLUMN "issuerName" varchar(100) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "Cheque" ADD COLUMN "issuerType" varchar(1) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "Cheque" ADD COLUMN "agentId" integer;--> statement-breakpoint
ALTER TABLE "Cheque" ADD COLUMN "instrument" varchar(6) DEFAULT 'CHEQUE' NOT NULL;--> statement-breakpoint
ALTER TABLE "Cheque" ADD COLUMN "fee" numeric(18, 6) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "Cheque" ADD CONSTRAINT "Cheque_agentId_Agent_id_fk" FOREIGN KEY ("agentId") REFERENCES "public"."Agent"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "Cheque" ADD CONSTRAINT "Cheque_issuer_type_check" CHECK ("Cheque"."issuerType" in ('','I','F'));--> statement-breakpoint
ALTER TABLE "Cheque" ADD CONSTRAINT "Cheque_instrument_check" CHECK ("Cheque"."instrument" in ('CHEQUE','IPS'));--> statement-breakpoint
ALTER TABLE "Cheque" ADD CONSTRAINT "Cheque_fee_check" CHECK ("Cheque"."fee" >= 0);--> statement-breakpoint
INSERT INTO "namo"."company_link" (tbl, col, link_tbl) VALUES ('Cheque', 'agentId', 'Agent');
--> statement-breakpoint
DROP TRIGGER namo_company_consistency ON public."Cheque";
--> statement-breakpoint
CREATE TRIGGER namo_company_consistency BEFORE INSERT OR UPDATE OF "companyId", "branchId", "partyId", "bankLedgerId", "agentId" ON public."Cheque"
  FOR EACH ROW EXECUTE FUNCTION "namo"."enforce_company"();
