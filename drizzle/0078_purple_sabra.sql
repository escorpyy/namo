ALTER TABLE "PurchaseTerm" DROP CONSTRAINT "PurchaseTerm_distribute_check";--> statement-breakpoint
ALTER TABLE "PurchaseBill" ADD COLUMN "costIncludesTerms" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "PurchaseTerm" ADD CONSTRAINT "PurchaseTerm_distribute_check" CHECK (NOT "PurchaseTerm"."distributeToLines" OR "PurchaseTerm"."isProductwise" OR "PurchaseTerm"."allocationBasis" IS NOT NULL);--> statement-breakpoint
-- Every general purchase term is now part of cost by default, except claimable VAT. Only term masters change: saved documents keep their own copy.
UPDATE "PurchaseTerm" SET "distributeToLines" = true, "allocationBasis" = coalesce("allocationBasis", 'VALUE')
 WHERE "category" = 'GENERAL' AND "vatTreatment" NOT IN ('INPUT_VAT', 'IMPORT_INPUT_VAT')
   AND ("vatTreatment" = 'NON_RECOVERABLE_VAT' OR ("code" NOT ILIKE '%vat%' AND "name" NOT ILIKE '%vat%'));
