CREATE TABLE "ChequePayment" (
	"id" serial PRIMARY KEY NOT NULL,
	"chequeId" integer NOT NULL,
	"voucherId" integer NOT NULL,
	"amount" numeric(18, 6) NOT NULL,
	"createdAt" timestamp (3) DEFAULT now() NOT NULL,
	CONSTRAINT "ChequePayment_amount_check" CHECK ("ChequePayment"."amount" > 0)
);
--> statement-breakpoint
ALTER TABLE "Cheque" DROP CONSTRAINT "Cheque_status_check";--> statement-breakpoint
ALTER TABLE "Cheque" ADD COLUMN "voucherNumber" varchar(30) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "ChequePayment" ADD CONSTRAINT "ChequePayment_chequeId_Cheque_id_fk" FOREIGN KEY ("chequeId") REFERENCES "public"."Cheque"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ChequePayment" ADD CONSTRAINT "ChequePayment_voucherId_CashBankVoucher_id_fk" FOREIGN KEY ("voucherId") REFERENCES "public"."CashBankVoucher"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ChequePayment_cheque_idx" ON "ChequePayment" USING btree ("chequeId");--> statement-breakpoint
CREATE UNIQUE INDEX "Cheque_voucher_number_key" ON "Cheque" USING btree ("branchId","voucherNumber") WHERE "Cheque"."voucherNumber" <> '';--> statement-breakpoint
ALTER TABLE "Cheque" ADD CONSTRAINT "Cheque_status_check" CHECK ("Cheque"."status" in ('PENDING','DEPOSITED','PARTIAL','CLEARED','BOUNCED','RETURNED','CANCELLED'));--> statement-breakpoint
-- cheques cleared before this: their voucher is their payment (it counts once posted)
INSERT INTO "ChequePayment" ("chequeId", "voucherId", "amount") SELECT id, "voucherId", "amount" FROM "Cheque" WHERE "status" = 'CLEARED' AND "voucherId" IS NOT NULL;
--> statement-breakpoint
INSERT INTO "namo"."company_source" (tbl, ord, via_col, via_tbl) VALUES ('ChequePayment', 1, 'chequeId', 'Cheque');
--> statement-breakpoint
INSERT INTO "namo"."company_link" (tbl, col, link_tbl) VALUES
  ('ChequePayment', 'chequeId', 'Cheque'),
  ('ChequePayment', 'voucherId', 'CashBankVoucher');
--> statement-breakpoint
CREATE TRIGGER namo_company_consistency BEFORE INSERT OR UPDATE OF "chequeId", "voucherId" ON public."ChequePayment"
  FOR EACH ROW EXECUTE FUNCTION "namo"."enforce_company"();
--> statement-breakpoint
CREATE TRIGGER "Audit_trail" AFTER INSERT OR UPDATE OR DELETE ON public."ChequePayment"
  FOR EACH ROW EXECUTE FUNCTION "namo"."audit_row"();
