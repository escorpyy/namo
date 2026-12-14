ALTER TABLE "PurchaseImportAssessment" ADD COLUMN "exemptLineIds" integer[] DEFAULT '{}'::integer[] NOT NULL;--> statement-breakpoint
ALTER TABLE "PurchaseImportAssessment" ADD COLUMN "vatTaxableValue" numeric(18, 6);--> statement-breakpoint
ALTER TABLE "PurchaseImportAssessment" ADD COLUMN "vatExemptValue" numeric(18, 6);--> statement-breakpoint
ALTER TABLE "PurchaseImportAssessment" ADD COLUMN "vatGoodsCounted" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "PurchaseImportAssessmentTerm" ADD COLUMN "inVatBase" boolean DEFAULT false NOT NULL;