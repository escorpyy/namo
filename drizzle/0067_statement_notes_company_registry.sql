-- The statement note tables (0065) were never registered as tenant tables.
INSERT INTO "namo"."company_source" (tbl, ord, via_col, via_tbl) VALUES
  ('StatementNote', 1, 'templateId', 'StatementTemplate'),
  ('StatementNoteLedger', 1, 'noteId', 'StatementNote');
--> statement-breakpoint
CREATE TRIGGER namo_company_consistency BEFORE INSERT OR UPDATE OF "templateId" ON public."StatementNote" FOR EACH ROW EXECUTE FUNCTION "namo"."enforce_company"();
--> statement-breakpoint
CREATE TRIGGER namo_company_consistency BEFORE INSERT OR UPDATE OF "noteId" ON public."StatementNoteLedger" FOR EACH ROW EXECUTE FUNCTION "namo"."enforce_company"();
