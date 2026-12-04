CREATE TABLE "StatementNote" (
  "id" serial PRIMARY KEY NOT NULL,
  "templateId" integer NOT NULL,
  "reference" varchar(32) DEFAULT '' NOT NULL,
  "title" varchar(160) NOT NULL,
  "sortOrder" integer DEFAULT 0 NOT NULL,
  "createdAt" timestamp(3) DEFAULT now() NOT NULL,
  "updatedAt" timestamp(3) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "StatementNoteLedger" (
  "id" serial PRIMARY KEY NOT NULL,
  "noteId" integer NOT NULL,
  "name" varchar(160) NOT NULL,
  "currentValue" numeric(18,6) DEFAULT '0' NOT NULL,
  "previousValue" numeric(18,6) DEFAULT '0' NOT NULL,
  "sortOrder" integer DEFAULT 0 NOT NULL,
  "createdAt" timestamp(3) DEFAULT now() NOT NULL,
  "updatedAt" timestamp(3) NOT NULL
);
--> statement-breakpoint
ALTER TABLE "StatementNote" ADD CONSTRAINT "StatementNote_templateId_StatementTemplate_id_fk" FOREIGN KEY ("templateId") REFERENCES "public"."StatementTemplate"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "StatementNoteLedger" ADD CONSTRAINT "StatementNoteLedger_noteId_StatementNote_id_fk" FOREIGN KEY ("noteId") REFERENCES "public"."StatementNote"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "StatementNote_id_templateId_key" ON "StatementNote" USING btree ("id", "templateId");
--> statement-breakpoint
CREATE UNIQUE INDEX "StatementNote_templateId_reference_key" ON "StatementNote" USING btree ("templateId", "reference") WHERE "StatementNote"."reference" <> '';
--> statement-breakpoint
CREATE INDEX "StatementNote_templateId_sortOrder_idx" ON "StatementNote" USING btree ("templateId", "sortOrder");
--> statement-breakpoint
CREATE INDEX "StatementNoteLedger_noteId_sortOrder_idx" ON "StatementNoteLedger" USING btree ("noteId", "sortOrder");
