CREATE TABLE "Bom" (
	"id" serial PRIMARY KEY NOT NULL,
	"companyId" integer NOT NULL,
	"productId" integer NOT NULL,
	"name" varchar(100) NOT NULL,
	"outputQty" numeric(18, 6) NOT NULL,
	"unitId" integer NOT NULL,
	"isDefault" boolean DEFAULT false NOT NULL,
	"isActive" boolean DEFAULT true NOT NULL,
	"remarks" varchar(1024),
	"createdBy" integer,
	"createdAt" timestamp (3) DEFAULT now() NOT NULL,
	"updatedAt" timestamp (3) NOT NULL,
	CONSTRAINT "Bom_outputQty_check" CHECK ("Bom"."outputQty" > 0),
	CONSTRAINT "Bom_default_active_check" CHECK (NOT "Bom"."isDefault" OR "Bom"."isActive")
);
--> statement-breakpoint
CREATE TABLE "BomLine" (
	"id" serial PRIMARY KEY NOT NULL,
	"bomId" integer NOT NULL,
	"lineNumber" integer NOT NULL,
	"productId" integer NOT NULL,
	"qty" numeric(18, 6) NOT NULL,
	"unitId" integer NOT NULL,
	CONSTRAINT "BomLine_qty_check" CHECK ("BomLine"."qty" > 0)
);
--> statement-breakpoint
ALTER TABLE "Bom" ADD CONSTRAINT "Bom_companyId_Company_id_fk" FOREIGN KEY ("companyId") REFERENCES "public"."Company"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "Bom" ADD CONSTRAINT "Bom_productId_Product_id_fk" FOREIGN KEY ("productId") REFERENCES "public"."Product"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "Bom" ADD CONSTRAINT "Bom_unitId_ProductUnit_id_fk" FOREIGN KEY ("unitId") REFERENCES "public"."ProductUnit"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "Bom" ADD CONSTRAINT "Bom_createdBy_User_id_fk" FOREIGN KEY ("createdBy") REFERENCES "public"."User"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "BomLine" ADD CONSTRAINT "BomLine_bomId_Bom_id_fk" FOREIGN KEY ("bomId") REFERENCES "public"."Bom"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "BomLine" ADD CONSTRAINT "BomLine_productId_Product_id_fk" FOREIGN KEY ("productId") REFERENCES "public"."Product"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "BomLine" ADD CONSTRAINT "BomLine_unitId_ProductUnit_id_fk" FOREIGN KEY ("unitId") REFERENCES "public"."ProductUnit"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "Bom_productId_name_key" ON "Bom" USING btree ("productId",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "Bom_one_default_key" ON "Bom" USING btree ("productId") WHERE "Bom"."isDefault";--> statement-breakpoint
CREATE INDEX "Bom_companyId_idx" ON "Bom" USING btree ("companyId");--> statement-breakpoint
CREATE UNIQUE INDEX "BomLine_bomId_productId_key" ON "BomLine" USING btree ("bomId","productId");--> statement-breakpoint
CREATE INDEX "BomLine_productId_idx" ON "BomLine" USING btree ("productId");--> statement-breakpoint
INSERT INTO "namo"."company_source" (tbl, ord, via_col, via_tbl) VALUES ('Bom', 1, NULL, NULL), ('BomLine', 1, 'bomId', 'Bom');--> statement-breakpoint
INSERT INTO "namo"."company_link" (tbl, col, link_tbl) VALUES ('Bom', 'productId', 'Product'), ('Bom', 'unitId', 'ProductUnit'), ('BomLine', 'productId', 'Product'), ('BomLine', 'unitId', 'ProductUnit');--> statement-breakpoint
CREATE TRIGGER namo_company_consistency BEFORE INSERT OR UPDATE OF "companyId", "productId", "unitId" ON public."Bom" FOR EACH ROW EXECUTE FUNCTION "namo"."enforce_company"();--> statement-breakpoint
CREATE TRIGGER namo_company_consistency BEFORE INSERT OR UPDATE OF "bomId", "productId", "unitId" ON public."BomLine" FOR EACH ROW EXECUTE FUNCTION "namo"."enforce_company"();--> statement-breakpoint
CREATE TRIGGER "Audit_trail" AFTER INSERT OR UPDATE OR DELETE ON public."Bom" FOR EACH ROW EXECUTE FUNCTION "namo"."audit_row"();--> statement-breakpoint
CREATE TRIGGER "Audit_trail" AFTER INSERT OR UPDATE OR DELETE ON public."BomLine" FOR EACH ROW EXECUTE FUNCTION "namo"."audit_row"();
