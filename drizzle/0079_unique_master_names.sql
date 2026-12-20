-- Master names: always UPPERCASE, single-spaced, and a General Ledger's name is unique within its company.
-- Order matters: (1) refuse with a readable list if two names would collide once normalised, (2) normalise what is stored,
-- (3) install a trigger so every future write (API, seed, import, raw SQL) is normalised the same way, (4) add the unique index.

-- (1) Collisions. A Party is a General Ledger, so its name is covered by the GeneralLedger check.
DO $$
DECLARE
  chk record;
  dup record;
  msg text := '';
BEGIN
  FOR chk IN SELECT * FROM (VALUES
    ('GeneralLedger',   'companyId',      'name'),
    ('AccountGroup',    'companyId',      'description'),
    ('AccountSubGroup', 'accountGroupId', 'description'),
    ('Branch',          'companyId',      'name'),
    ('Area',            'companyId',      'name'),
    ('SubArea',         'areaId',         'name'),
    ('ProductGroup',    'companyId',      'name'),
    ('ProductSubGroup', 'productGroupId', 'name'),
    ('ProductUnit',     'companyId',      'name'),
    ('StockCategory',   'companyId',      'name')
  ) AS v(tbl, scope, col)
  LOOP
    FOR dup IN EXECUTE format(
      'SELECT %1$I AS scope_id, upper(regexp_replace(btrim(%2$I), ''\s+'', '' '', ''g'')) AS norm, string_agg(''id '' || id || '': '' || quote_literal(%2$I), '', '') AS ids, count(*) AS n
         FROM public.%3$I GROUP BY 1, 2 HAVING count(*) > 1', chk.scope, chk.col, chk.tbl)
    LOOP
      msg := msg || format(E'\n  %s (%s %s): "%s" is used %s times -> %s', chk.tbl, chk.scope, dup.scope_id, dup.norm, dup.n, dup.ids);
    END LOOP;
  END LOOP;
  IF msg <> '' THEN
    RAISE EXCEPTION E'Cannot make master names unique: these names collide once trimmed and uppercased. Rename or merge them, then run the migration again.%', msg;
  END IF;
END $$;
--> statement-breakpoint

-- (2) Normalise what is stored. Only rows that actually change are touched.
UPDATE "GeneralLedger"   SET "name"        = upper(regexp_replace(btrim("name"), '\s+', ' ', 'g'))        WHERE "name"        IS DISTINCT FROM upper(regexp_replace(btrim("name"), '\s+', ' ', 'g'));--> statement-breakpoint
UPDATE "AccountGroup"    SET "description" = upper(regexp_replace(btrim("description"), '\s+', ' ', 'g')) WHERE "description" IS DISTINCT FROM upper(regexp_replace(btrim("description"), '\s+', ' ', 'g'));--> statement-breakpoint
UPDATE "AccountSubGroup" SET "description" = upper(regexp_replace(btrim("description"), '\s+', ' ', 'g')) WHERE "description" IS DISTINCT FROM upper(regexp_replace(btrim("description"), '\s+', ' ', 'g'));--> statement-breakpoint
UPDATE "SubLedger"       SET "name"        = upper(regexp_replace(btrim("name"), '\s+', ' ', 'g'))        WHERE "name"        IS DISTINCT FROM upper(regexp_replace(btrim("name"), '\s+', ' ', 'g'));--> statement-breakpoint
UPDATE "Branch"          SET "name"        = upper(regexp_replace(btrim("name"), '\s+', ' ', 'g'))        WHERE "name"        IS DISTINCT FROM upper(regexp_replace(btrim("name"), '\s+', ' ', 'g'));--> statement-breakpoint
UPDATE "Area"            SET "name"        = upper(regexp_replace(btrim("name"), '\s+', ' ', 'g'))        WHERE "name"        IS DISTINCT FROM upper(regexp_replace(btrim("name"), '\s+', ' ', 'g'));--> statement-breakpoint
UPDATE "SubArea"         SET "name"        = upper(regexp_replace(btrim("name"), '\s+', ' ', 'g'))        WHERE "name"        IS DISTINCT FROM upper(regexp_replace(btrim("name"), '\s+', ' ', 'g'));--> statement-breakpoint
UPDATE "Agent"           SET "name"        = upper(regexp_replace(btrim("name"), '\s+', ' ', 'g'))        WHERE "name"        IS DISTINCT FROM upper(regexp_replace(btrim("name"), '\s+', ' ', 'g'));--> statement-breakpoint
UPDATE "ProductGroup"    SET "name"        = upper(regexp_replace(btrim("name"), '\s+', ' ', 'g'))        WHERE "name"        IS DISTINCT FROM upper(regexp_replace(btrim("name"), '\s+', ' ', 'g'));--> statement-breakpoint
UPDATE "ProductSubGroup" SET "name"        = upper(regexp_replace(btrim("name"), '\s+', ' ', 'g'))        WHERE "name"        IS DISTINCT FROM upper(regexp_replace(btrim("name"), '\s+', ' ', 'g'));--> statement-breakpoint
UPDATE "ProductUnit"     SET "name"        = upper(regexp_replace(btrim("name"), '\s+', ' ', 'g'))        WHERE "name"        IS DISTINCT FROM upper(regexp_replace(btrim("name"), '\s+', ' ', 'g'));--> statement-breakpoint
UPDATE "StockCategory"   SET "name"        = upper(regexp_replace(btrim("name"), '\s+', ' ', 'g'))        WHERE "name"        IS DISTINCT FROM upper(regexp_replace(btrim("name"), '\s+', ' ', 'g'));--> statement-breakpoint
UPDATE "Location"        SET "name"        = upper(regexp_replace(btrim("name"), '\s+', ' ', 'g'))        WHERE "name"        IS DISTINCT FROM upper(regexp_replace(btrim("name"), '\s+', ' ', 'g'));--> statement-breakpoint
UPDATE "PurchaseTerm"    SET "name"        = upper(regexp_replace(btrim("name"), '\s+', ' ', 'g'))        WHERE "name"        IS DISTINCT FROM upper(regexp_replace(btrim("name"), '\s+', ' ', 'g'));--> statement-breakpoint
UPDATE "SalesTerm"       SET "name"        = upper(regexp_replace(btrim("name"), '\s+', ' ', 'g'))        WHERE "name"        IS DISTINCT FROM upper(regexp_replace(btrim("name"), '\s+', ' ', 'g'));--> statement-breakpoint
UPDATE "Product"         SET "description" = upper(regexp_replace(btrim("description"), '\s+', ' ', 'g')), "shortName" = upper(regexp_replace(btrim("shortName"), '\s+', ' ', 'g'))
  WHERE "description" IS DISTINCT FROM upper(regexp_replace(btrim("description"), '\s+', ' ', 'g')) OR "shortName" IS DISTINCT FROM upper(regexp_replace(btrim("shortName"), '\s+', ' ', 'g'));--> statement-breakpoint

-- (3) One trigger function, told which column is the name (TG_ARGV[0]); NULL stays NULL.
CREATE OR REPLACE FUNCTION namo.normalize_master_name()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  col text;
  cur text;
BEGIN
  FOREACH col IN ARRAY TG_ARGV LOOP
    cur := to_jsonb(NEW) ->> col;
    IF cur IS NOT NULL THEN
      NEW := jsonb_populate_record(NEW, jsonb_build_object(col, upper(regexp_replace(btrim(cur), '\s+', ' ', 'g'))));
    END IF;
  END LOOP;
  RETURN NEW;
END;
$function$;
--> statement-breakpoint
CREATE TRIGGER "GeneralLedger_normalize_name"   BEFORE INSERT OR UPDATE ON "GeneralLedger"   FOR EACH ROW EXECUTE FUNCTION namo.normalize_master_name('name');--> statement-breakpoint
CREATE TRIGGER "AccountGroup_normalize_name"    BEFORE INSERT OR UPDATE ON "AccountGroup"    FOR EACH ROW EXECUTE FUNCTION namo.normalize_master_name('description');--> statement-breakpoint
CREATE TRIGGER "AccountSubGroup_normalize_name" BEFORE INSERT OR UPDATE ON "AccountSubGroup" FOR EACH ROW EXECUTE FUNCTION namo.normalize_master_name('description');--> statement-breakpoint
CREATE TRIGGER "SubLedger_normalize_name"       BEFORE INSERT OR UPDATE ON "SubLedger"       FOR EACH ROW EXECUTE FUNCTION namo.normalize_master_name('name');--> statement-breakpoint
CREATE TRIGGER "Branch_normalize_name"          BEFORE INSERT OR UPDATE ON "Branch"          FOR EACH ROW EXECUTE FUNCTION namo.normalize_master_name('name');--> statement-breakpoint
CREATE TRIGGER "Area_normalize_name"            BEFORE INSERT OR UPDATE ON "Area"            FOR EACH ROW EXECUTE FUNCTION namo.normalize_master_name('name');--> statement-breakpoint
CREATE TRIGGER "SubArea_normalize_name"         BEFORE INSERT OR UPDATE ON "SubArea"         FOR EACH ROW EXECUTE FUNCTION namo.normalize_master_name('name');--> statement-breakpoint
CREATE TRIGGER "Agent_normalize_name"           BEFORE INSERT OR UPDATE ON "Agent"           FOR EACH ROW EXECUTE FUNCTION namo.normalize_master_name('name');--> statement-breakpoint
CREATE TRIGGER "ProductGroup_normalize_name"    BEFORE INSERT OR UPDATE ON "ProductGroup"    FOR EACH ROW EXECUTE FUNCTION namo.normalize_master_name('name');--> statement-breakpoint
CREATE TRIGGER "ProductSubGroup_normalize_name" BEFORE INSERT OR UPDATE ON "ProductSubGroup" FOR EACH ROW EXECUTE FUNCTION namo.normalize_master_name('name');--> statement-breakpoint
CREATE TRIGGER "ProductUnit_normalize_name"     BEFORE INSERT OR UPDATE ON "ProductUnit"     FOR EACH ROW EXECUTE FUNCTION namo.normalize_master_name('name');--> statement-breakpoint
CREATE TRIGGER "StockCategory_normalize_name"   BEFORE INSERT OR UPDATE ON "StockCategory"   FOR EACH ROW EXECUTE FUNCTION namo.normalize_master_name('name');--> statement-breakpoint
CREATE TRIGGER "Location_normalize_name"        BEFORE INSERT OR UPDATE ON "Location"        FOR EACH ROW EXECUTE FUNCTION namo.normalize_master_name('name');--> statement-breakpoint
CREATE TRIGGER "PurchaseTerm_normalize_name"    BEFORE INSERT OR UPDATE ON "PurchaseTerm"    FOR EACH ROW EXECUTE FUNCTION namo.normalize_master_name('name');--> statement-breakpoint
CREATE TRIGGER "SalesTerm_normalize_name"       BEFORE INSERT OR UPDATE ON "SalesTerm"       FOR EACH ROW EXECUTE FUNCTION namo.normalize_master_name('name');--> statement-breakpoint
CREATE TRIGGER "Product_normalize_name"         BEFORE INSERT OR UPDATE ON "Product"         FOR EACH ROW EXECUTE FUNCTION namo.normalize_master_name('description', 'shortName');--> statement-breakpoint

-- (4) A ledger (and so a party) name is unique within its company. Names are already normalised, so this is case-insensitive.
CREATE UNIQUE INDEX "GeneralLedger_companyId_name_key" ON "GeneralLedger" USING btree ("companyId","name");
