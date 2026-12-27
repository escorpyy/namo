CREATE TABLE "Cheque" (
	"id" serial PRIMARY KEY NOT NULL,
	"companyId" integer NOT NULL,
	"branchId" integer NOT NULL,
	"direction" varchar(8) NOT NULL,
	"partyId" integer NOT NULL,
	"bankLedgerId" integer,
	"drawerBank" varchar(50) DEFAULT '' NOT NULL,
	"chequeNumber" varchar(30) NOT NULL,
	"chequeDate" date NOT NULL,
	"amount" numeric(18, 6) NOT NULL,
	"status" varchar(10) DEFAULT 'PENDING' NOT NULL,
	"statusDate" date NOT NULL,
	"remarks" varchar(200) DEFAULT '' NOT NULL,
	"createdBy" integer,
	"createdAt" timestamp (3) DEFAULT now() NOT NULL,
	"updatedAt" timestamp (3) NOT NULL,
	CONSTRAINT "Cheque_direction_check" CHECK ("Cheque"."direction" in ('RECEIVED','ISSUED')),
	CONSTRAINT "Cheque_status_check" CHECK ("Cheque"."status" in ('PENDING','DEPOSITED','CLEARED','BOUNCED','RETURNED','CANCELLED')),
	CONSTRAINT "Cheque_amount_check" CHECK ("Cheque"."amount" > 0),
	CONSTRAINT "Cheque_issued_bank_check" CHECK ("Cheque"."direction" <> 'ISSUED' or "Cheque"."bankLedgerId" is not null)
);
--> statement-breakpoint
CREATE TABLE "ChequeEvent" (
	"id" serial PRIMARY KEY NOT NULL,
	"chequeId" integer NOT NULL,
	"status" varchar(10) NOT NULL,
	"eventDate" date NOT NULL,
	"note" varchar(200) DEFAULT '' NOT NULL,
	"createdBy" integer,
	"createdAt" timestamp (3) DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "Cheque" ADD CONSTRAINT "Cheque_companyId_Company_id_fk" FOREIGN KEY ("companyId") REFERENCES "public"."Company"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "Cheque" ADD CONSTRAINT "Cheque_branchId_Branch_id_fk" FOREIGN KEY ("branchId") REFERENCES "public"."Branch"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "Cheque" ADD CONSTRAINT "Cheque_partyId_Party_id_fk" FOREIGN KEY ("partyId") REFERENCES "public"."Party"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "Cheque" ADD CONSTRAINT "Cheque_bankLedgerId_GeneralLedger_id_fk" FOREIGN KEY ("bankLedgerId") REFERENCES "public"."GeneralLedger"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "Cheque" ADD CONSTRAINT "Cheque_createdBy_User_id_fk" FOREIGN KEY ("createdBy") REFERENCES "public"."User"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ChequeEvent" ADD CONSTRAINT "ChequeEvent_chequeId_Cheque_id_fk" FOREIGN KEY ("chequeId") REFERENCES "public"."Cheque"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ChequeEvent" ADD CONSTRAINT "ChequeEvent_createdBy_User_id_fk" FOREIGN KEY ("createdBy") REFERENCES "public"."User"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "Cheque_issued_number_key" ON "Cheque" USING btree ("companyId","bankLedgerId","chequeNumber") WHERE "Cheque"."direction" = 'ISSUED';--> statement-breakpoint
CREATE UNIQUE INDEX "Cheque_received_number_key" ON "Cheque" USING btree ("companyId","partyId","drawerBank","chequeNumber") WHERE "Cheque"."direction" = 'RECEIVED' and "Cheque"."status" <> 'CANCELLED';--> statement-breakpoint
CREATE INDEX "Cheque_register_idx" ON "Cheque" USING btree ("companyId","branchId","direction","status","chequeDate");--> statement-breakpoint
CREATE INDEX "ChequeEvent_cheque_idx" ON "ChequeEvent" USING btree ("chequeId");--> statement-breakpoint
INSERT INTO "namo"."company_source" (tbl, ord, via_col, via_tbl) VALUES
  ('Cheque', 1, NULL, NULL),
  ('ChequeEvent', 1, 'chequeId', 'Cheque');
--> statement-breakpoint
INSERT INTO "namo"."company_link" (tbl, col, link_tbl) VALUES
  ('Cheque', 'branchId', 'Branch'),
  ('Cheque', 'partyId', 'Party'),
  ('Cheque', 'bankLedgerId', 'GeneralLedger'),
  ('ChequeEvent', 'chequeId', 'Cheque');
--> statement-breakpoint
CREATE TRIGGER namo_company_consistency BEFORE INSERT OR UPDATE OF "companyId", "branchId", "partyId", "bankLedgerId" ON public."Cheque"
  FOR EACH ROW EXECUTE FUNCTION "namo"."enforce_company"();
--> statement-breakpoint
CREATE TRIGGER namo_company_consistency BEFORE INSERT OR UPDATE OF "chequeId" ON public."ChequeEvent"
  FOR EACH ROW EXECUTE FUNCTION "namo"."enforce_company"();
--> statement-breakpoint
CREATE TRIGGER "Audit_trail" AFTER INSERT OR UPDATE OR DELETE ON public."Cheque"
  FOR EACH ROW EXECUTE FUNCTION "namo"."audit_row"();
--> statement-breakpoint
CREATE TRIGGER "Audit_trail" AFTER INSERT OR UPDATE OR DELETE ON public."ChequeEvent"
  FOR EACH ROW EXECUTE FUNCTION "namo"."audit_row"();
