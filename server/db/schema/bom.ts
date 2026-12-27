import { sql } from "drizzle-orm";
import { boolean, check, index, integer, pgTable, serial, uniqueIndex, varchar } from "drizzle-orm/pg-core";
import { createdAt, money, updatedAt } from "./_helpers";
import { company, user } from "./core";
import { product, productUnit } from "./products";

// Bill of materials: what it takes to make `outputQty` of one finished product. A master, so it moves no stock and posts nothing.
// A product may have several (recipes, batch sizes); one of the active ones is the default. Quantities are in each product's stock unit.
export const bom = pgTable(
  "Bom",
  {
    id: serial().primaryKey(),
    companyId: integer().notNull().references(() => company.id, { onDelete: "restrict" }),
    productId: integer().notNull().references(() => product.id, { onDelete: "restrict" }),
    name: varchar({ length: 100 }).notNull(),
    outputQty: money().notNull(),
    unitId: integer().notNull().references(() => productUnit.id, { onDelete: "restrict" }),
    isDefault: boolean().notNull().default(false),
    isActive: boolean().notNull().default(true),
    remarks: varchar({ length: 1024 }),
    createdBy: integer().references(() => user.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("Bom_productId_name_key").on(t.productId, sql`lower(${t.name})`),
    uniqueIndex("Bom_one_default_key").on(t.productId).where(sql`${t.isDefault}`),
    index("Bom_companyId_idx").on(t.companyId),
    check("Bom_outputQty_check", sql`${t.outputQty} > 0`),
    check("Bom_default_active_check", sql`NOT ${t.isDefault} OR ${t.isActive}`),
  ],
);

export const bomLine = pgTable(
  "BomLine",
  {
    id: serial().primaryKey(),
    bomId: integer().notNull().references(() => bom.id, { onDelete: "cascade" }),
    lineNumber: integer().notNull(),
    productId: integer().notNull().references(() => product.id, { onDelete: "restrict" }),
    qty: money().notNull(),
    unitId: integer().notNull().references(() => productUnit.id, { onDelete: "restrict" }),
  },
  (t) => [
    uniqueIndex("BomLine_bomId_productId_key").on(t.bomId, t.productId),
    index("BomLine_productId_idx").on(t.productId),
    check("BomLine_qty_check", sql`${t.qty} > 0`),
  ],
);
