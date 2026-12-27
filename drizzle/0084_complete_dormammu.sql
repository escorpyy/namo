CREATE TABLE "BankSetting" (
	"id" serial PRIMARY KEY NOT NULL,
	"companyId" integer NOT NULL,
	"code" varchar(10) NOT NULL,
	"isActive" boolean DEFAULT true NOT NULL,
	"createdAt" timestamp (3) DEFAULT now() NOT NULL,
	"updatedAt" timestamp (3) NOT NULL,
	"bankLedgerId" integer NOT NULL,
	"minimumBalance" numeric(18, 6),
	"ipsCharge" numeric(18, 6)
);
--> statement-breakpoint
CREATE TABLE "BounceReason" (
	"id" serial PRIMARY KEY NOT NULL,
	"companyId" integer NOT NULL,
	"code" varchar(10) NOT NULL,
	"isActive" boolean DEFAULT true NOT NULL,
	"createdAt" timestamp (3) DEFAULT now() NOT NULL,
	"updatedAt" timestamp (3) NOT NULL,
	"name" varchar(100) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ChequeBook" (
	"id" serial PRIMARY KEY NOT NULL,
	"companyId" integer NOT NULL,
	"code" varchar(10) NOT NULL,
	"isActive" boolean DEFAULT true NOT NULL,
	"createdAt" timestamp (3) DEFAULT now() NOT NULL,
	"updatedAt" timestamp (3) NOT NULL,
	"bankLedgerId" integer NOT NULL,
	"startNo" varchar(15) NOT NULL,
	"endNo" varchar(15) NOT NULL,
	CONSTRAINT "ChequeBook_range_check" CHECK (case when "ChequeBook"."startNo" ~ '^[0-9]+$' and "ChequeBook"."endNo" ~ '^[0-9]+$' then "ChequeBook"."endNo"::bigint >= "ChequeBook"."startNo"::bigint else false end)
);
--> statement-breakpoint
CREATE TABLE "FollowUpResponse" (
	"id" serial PRIMARY KEY NOT NULL,
	"companyId" integer NOT NULL,
	"code" varchar(10) NOT NULL,
	"isActive" boolean DEFAULT true NOT NULL,
	"createdAt" timestamp (3) DEFAULT now() NOT NULL,
	"updatedAt" timestamp (3) NOT NULL,
	"name" varchar(100) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "MessageTemplate" (
	"id" serial PRIMARY KEY NOT NULL,
	"companyId" integer NOT NULL,
	"code" varchar(10) NOT NULL,
	"isActive" boolean DEFAULT true NOT NULL,
	"createdAt" timestamp (3) DEFAULT now() NOT NULL,
	"updatedAt" timestamp (3) NOT NULL,
	"name" varchar(100) NOT NULL,
	"message" varchar(1000) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "PartyBank" (
	"id" serial PRIMARY KEY NOT NULL,
	"companyId" integer NOT NULL,
	"code" varchar(10) NOT NULL,
	"isActive" boolean DEFAULT true NOT NULL,
	"createdAt" timestamp (3) DEFAULT now() NOT NULL,
	"updatedAt" timestamp (3) NOT NULL,
	"partyId" integer NOT NULL,
	"bankName" varchar(50) NOT NULL,
	"accountNumber" varchar(30),
	"accountName" varchar(100),
	"holderType" varchar(1)
);
--> statement-breakpoint
ALTER TABLE "BankSetting" ADD CONSTRAINT "BankSetting_companyId_Company_id_fk" FOREIGN KEY ("companyId") REFERENCES "public"."Company"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "BankSetting" ADD CONSTRAINT "BankSetting_bankLedgerId_GeneralLedger_id_fk" FOREIGN KEY ("bankLedgerId") REFERENCES "public"."GeneralLedger"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "BounceReason" ADD CONSTRAINT "BounceReason_companyId_Company_id_fk" FOREIGN KEY ("companyId") REFERENCES "public"."Company"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ChequeBook" ADD CONSTRAINT "ChequeBook_companyId_Company_id_fk" FOREIGN KEY ("companyId") REFERENCES "public"."Company"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ChequeBook" ADD CONSTRAINT "ChequeBook_bankLedgerId_GeneralLedger_id_fk" FOREIGN KEY ("bankLedgerId") REFERENCES "public"."GeneralLedger"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "FollowUpResponse" ADD CONSTRAINT "FollowUpResponse_companyId_Company_id_fk" FOREIGN KEY ("companyId") REFERENCES "public"."Company"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "MessageTemplate" ADD CONSTRAINT "MessageTemplate_companyId_Company_id_fk" FOREIGN KEY ("companyId") REFERENCES "public"."Company"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "PartyBank" ADD CONSTRAINT "PartyBank_companyId_Company_id_fk" FOREIGN KEY ("companyId") REFERENCES "public"."Company"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "PartyBank" ADD CONSTRAINT "PartyBank_partyId_Party_id_fk" FOREIGN KEY ("partyId") REFERENCES "public"."Party"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "BankSetting_companyId_code_key" ON "BankSetting" USING btree ("companyId","code");--> statement-breakpoint
CREATE UNIQUE INDEX "BankSetting_companyId_bankLedgerId_key" ON "BankSetting" USING btree ("companyId","bankLedgerId");--> statement-breakpoint
CREATE UNIQUE INDEX "BounceReason_companyId_code_key" ON "BounceReason" USING btree ("companyId","code");--> statement-breakpoint
CREATE UNIQUE INDEX "BounceReason_companyId_name_key" ON "BounceReason" USING btree ("companyId","name");--> statement-breakpoint
CREATE UNIQUE INDEX "ChequeBook_companyId_code_key" ON "ChequeBook" USING btree ("companyId","code");--> statement-breakpoint
CREATE UNIQUE INDEX "FollowUpResponse_companyId_code_key" ON "FollowUpResponse" USING btree ("companyId","code");--> statement-breakpoint
CREATE UNIQUE INDEX "FollowUpResponse_companyId_name_key" ON "FollowUpResponse" USING btree ("companyId","name");--> statement-breakpoint
CREATE UNIQUE INDEX "MessageTemplate_companyId_code_key" ON "MessageTemplate" USING btree ("companyId","code");--> statement-breakpoint
CREATE UNIQUE INDEX "MessageTemplate_companyId_name_key" ON "MessageTemplate" USING btree ("companyId","name");--> statement-breakpoint
CREATE UNIQUE INDEX "PartyBank_companyId_code_key" ON "PartyBank" USING btree ("companyId","code");
--> statement-breakpoint
INSERT INTO "namo"."company_source" (tbl, ord, via_col, via_tbl) VALUES ('PartyBank', 1, NULL, NULL);
--> statement-breakpoint
INSERT INTO "namo"."company_link" (tbl, col, link_tbl) VALUES ('PartyBank', 'partyId', 'Party');
--> statement-breakpoint
CREATE TRIGGER namo_company_consistency BEFORE INSERT OR UPDATE OF "companyId", "partyId" ON public."PartyBank"
  FOR EACH ROW EXECUTE FUNCTION "namo"."enforce_company"();
--> statement-breakpoint
INSERT INTO "namo"."company_source" (tbl, ord, via_col, via_tbl) VALUES ('ChequeBook', 1, NULL, NULL);
--> statement-breakpoint
INSERT INTO "namo"."company_link" (tbl, col, link_tbl) VALUES ('ChequeBook', 'bankLedgerId', 'GeneralLedger');
--> statement-breakpoint
CREATE TRIGGER namo_company_consistency BEFORE INSERT OR UPDATE OF "companyId", "bankLedgerId" ON public."ChequeBook"
  FOR EACH ROW EXECUTE FUNCTION "namo"."enforce_company"();
--> statement-breakpoint
INSERT INTO "namo"."company_source" (tbl, ord, via_col, via_tbl) VALUES ('BankSetting', 1, NULL, NULL);
--> statement-breakpoint
INSERT INTO "namo"."company_link" (tbl, col, link_tbl) VALUES ('BankSetting', 'bankLedgerId', 'GeneralLedger');
--> statement-breakpoint
CREATE TRIGGER namo_company_consistency BEFORE INSERT OR UPDATE OF "companyId", "bankLedgerId" ON public."BankSetting"
  FOR EACH ROW EXECUTE FUNCTION "namo"."enforce_company"();
--> statement-breakpoint
INSERT INTO "namo"."company_source" (tbl, ord, via_col, via_tbl) VALUES ('BounceReason', 1, NULL, NULL);
--> statement-breakpoint
CREATE TRIGGER namo_company_consistency BEFORE INSERT OR UPDATE OF "companyId" ON public."BounceReason"
  FOR EACH ROW EXECUTE FUNCTION "namo"."enforce_company"();
--> statement-breakpoint
INSERT INTO "namo"."company_source" (tbl, ord, via_col, via_tbl) VALUES ('FollowUpResponse', 1, NULL, NULL);
--> statement-breakpoint
CREATE TRIGGER namo_company_consistency BEFORE INSERT OR UPDATE OF "companyId" ON public."FollowUpResponse"
  FOR EACH ROW EXECUTE FUNCTION "namo"."enforce_company"();
--> statement-breakpoint
INSERT INTO "namo"."company_source" (tbl, ord, via_col, via_tbl) VALUES ('MessageTemplate', 1, NULL, NULL);
--> statement-breakpoint
CREATE TRIGGER namo_company_consistency BEFORE INSERT OR UPDATE OF "companyId" ON public."MessageTemplate"
  FOR EACH ROW EXECUTE FUNCTION "namo"."enforce_company"();
