ALTER TABLE "ProductUnit" ADD COLUMN "description" varchar(200);--> statement-breakpoint
ALTER TABLE "StockDetail" ADD COLUMN "useAlternateUnits" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- products that already have alternate units keep them
UPDATE "StockDetail" SET "useAlternateUnits" = true WHERE id IN (SELECT "stockDetailId" FROM "AlternateUnit");
