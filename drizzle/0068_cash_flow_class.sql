ALTER TABLE "AccountGroup" ADD COLUMN "cashFlowClass" varchar(20);--> statement-breakpoint
ALTER TABLE "AccountSubGroup" ADD COLUMN "cashFlowClass" varchar(20);--> statement-breakpoint
ALTER TABLE "GeneralLedger" ADD COLUMN "cashFlowClass" varchar(20);