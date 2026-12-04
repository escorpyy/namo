// fs.seed — the system "NFRS for SMEs" statement template (Profit & Loss + Balance Sheet), as pure data.
//
// Layout follows the audited NFRS statements (SFP / P&L and their note numbers). Every line is placed by CODE, never by name:
//   { group: "AG002" }       account group, by chart-catalogue code (see GROUP_CATALOGUE in companyDefaults.ts)
//   { sub: "AG001/AS004" }   account subgroup, as "group/sub" catalogue code
//   { role: "CASH_BOOK" }    GL Setup role (resolves to whatever ledger the company mapped)
//   { flag: "IS_CASH_OR_BANK" }
// so renaming a group or subgroup never moves it between statement sections. A subgroup beats its group, and a role/ledger beats both
// (the engine's resolution order), which is how Opening/Closing Stock stay out of Sales and Purchases.
//
// Nothing here touches the database; statementTemplateSeed.ts resolves the codes to this company's IDs.
import type { GlRoleKey } from "../../../shared/glSetup";
import type { TemplateDefinition } from "../../services/statementTemplates";

export const NFRS_SME_TEMPLATE_NAME = "NFRS for SMEs";
export const NFRS_SME_TEMPLATE_DESCRIPTION = "System template: Profit & Loss and Statement of Financial Position laid out as in the NFRS for SMEs model statements. Copy it to customise.";

export type SeedSelector = { group: string } | { sub: string } | { role: GlRoleKey } | { flag: "IS_CASH_OR_BANK" };
export type SeedTarget =
  | { accountGroupId: number } | { accountSubGroupId: number } | { glSetupRole: string } | { accountFlag: "IS_CASH_OR_BANK" };
type AcctType = "ASSET" | "LIABILITY" | "EQUITY" | "REVENUE" | "EXPENSE";
type SeedLine = {
  st: "PL" | "BS"; code: string; label: string; parent?: string;
  kind: "HEADING" | "MAPPED" | "COMPUTED";
  nature?: "DEBIT" | "CREDIT"; types?: AcctType[]; role?: string; note?: string;
  drill?: "NONE" | "GROUP" | "SUBGROUP" | "LEDGER"; showZero?: boolean;
  map?: SeedSelector[];
  /** Computed lines: signed terms. A roll-up (children listed here) is what the tree editor shows as a section total. */
  terms?: Array<[1 | -1, string]>;
};

const E: AcctType[] = ["EXPENSE"], R: AcctType[] = ["REVENUE"], A: AcctType[] = ["ASSET"], L: AcctType[] = ["LIABILITY"], Q: AcctType[] = ["EQUITY"];
const g = (group: string): SeedSelector => ({ group }), s = (sub: string): SeedSelector => ({ sub }), r = (role: GlRoleKey): SeedSelector => ({ role });

export const NFRS_SME_LINES: SeedLine[] = [
  // ---------------------------------------------------------------- Profit & Loss (selected-period movement)
  { st: "PL", code: "PL.REV", label: "Revenue from Operations", kind: "MAPPED", nature: "CREDIT", types: R, note: "21", drill: "SUBGROUP",
    map: [s("AG005/AS001"), s("AG005/AS002"), g("AG005")] },
  { st: "PL", code: "PL.COGS", label: "Cost of Goods Sold", kind: "COMPUTED", note: "23", showZero: false,
    terms: [[1, "PL.COGS.OPEN"], [1, "PL.COGS.PUR"], [1, "PL.COGS.DIR"], [-1, "PL.COGS.CLOSE"]] },
  { st: "PL", code: "PL.COGS.OPEN", parent: "PL.COGS", label: "Opening Stock", kind: "MAPPED", nature: "DEBIT", types: E, map: [r("OPENING_STOCK_PL")] },
  { st: "PL", code: "PL.COGS.PUR", parent: "PL.COGS", label: "Net Purchases", kind: "MAPPED", nature: "DEBIT", types: E, drill: "SUBGROUP",
    map: [s("AG007/AS001"), s("AG007/AS002")] },
  { st: "PL", code: "PL.COGS.DIR", parent: "PL.COGS", label: "Direct Costs", kind: "MAPPED", nature: "DEBIT", types: E, drill: "SUBGROUP",
    map: [s("AG007/AS003"), s("AG007/AS004"), s("AG007/AS005"), g("AG007")] },
  { st: "PL", code: "PL.COGS.CLOSE", parent: "PL.COGS", label: "Less: Closing Stock", kind: "MAPPED", nature: "CREDIT", types: R, map: [r("CLOSING_STOCK_PL")] },
  { st: "PL", code: "PL.GP", label: "Gross Profit", kind: "COMPUTED", role: "GROSS_PROFIT", showZero: true, terms: [[1, "PL.REV"], [-1, "PL.COGS"]] },
  { st: "PL", code: "PL.OI", label: "Other Income", kind: "MAPPED", nature: "CREDIT", types: R, note: "22", drill: "SUBGROUP", map: [g("AG006")] },
  { st: "PL", code: "PL.EMP", label: "Employee Cost", kind: "MAPPED", nature: "DEBIT", types: E, note: "24", drill: "LEDGER", map: [s("AG008/AS002")] },
  { st: "PL", code: "PL.FIN", label: "Finance Cost", kind: "MAPPED", nature: "DEBIT", types: E, note: "27", drill: "LEDGER", map: [s("AG008/AS008")] },
  { st: "PL", code: "PL.DEP", label: "Depreciation & Amortization", kind: "MAPPED", nature: "DEBIT", types: E, map: [s("AG008/AS006")] },
  { st: "PL", code: "PL.ADM", label: "Administrative & Operating Expenses", kind: "MAPPED", nature: "DEBIT", types: E, note: "26", drill: "SUBGROUP", map: [g("AG008")] },
  { st: "PL", code: "PL.PBT", label: "Profit / (Loss) before Tax", kind: "COMPUTED", showZero: true,
    terms: [[1, "PL.GP"], [1, "PL.OI"], [-1, "PL.EMP"], [-1, "PL.FIN"], [-1, "PL.DEP"], [-1, "PL.ADM"]] },
  { st: "PL", code: "PL.PAT", label: "Profit / (Loss) for the Year", kind: "COMPUTED", role: "PROFIT_FOR_PERIOD", showZero: true, terms: [[1, "PL.PBT"]] },

  // ---------------------------------------------------------------- Statement of Financial Position (closing balance)
  { st: "BS", code: "BS.NCA", label: "Non-Current Assets", kind: "COMPUTED", role: "TOTAL_NONCURRENT_ASSETS", showZero: true,
    terms: [[1, "BS.NCA.PPE"], [1, "BS.NCA.INT"], [1, "BS.NCA.INV"], [1, "BS.NCA.OTH"]] },
  { st: "BS", code: "BS.NCA.PPE", parent: "BS.NCA", label: "Property, Plant & Equipment", kind: "MAPPED", nature: "DEBIT", types: A, note: "4", drill: "SUBGROUP", map: [g("AG002")] },
  { st: "BS", code: "BS.NCA.INT", parent: "BS.NCA", label: "Intangible Assets", kind: "MAPPED", nature: "DEBIT", types: A, note: "5", map: [s("AG013/AS003")] },
  { st: "BS", code: "BS.NCA.INV", parent: "BS.NCA", label: "Long-term Investments", kind: "MAPPED", nature: "DEBIT", types: A, map: [s("AG013/AS001")] },
  { st: "BS", code: "BS.NCA.OTH", parent: "BS.NCA", label: "Other Non-Current Assets", kind: "MAPPED", nature: "DEBIT", types: A, note: "8.1", drill: "SUBGROUP", map: [g("AG013")] },
  { st: "BS", code: "BS.CA", label: "Current Assets", kind: "COMPUTED", role: "TOTAL_CURRENT_ASSETS", showZero: true,
    terms: [[1, "BS.CA.INV"], [1, "BS.CA.REC"], [1, "BS.CA.CASH"], [1, "BS.CA.PRE"], [1, "BS.CA.OTH"]] },
  { st: "BS", code: "BS.CA.INV", parent: "BS.CA", label: "Inventories", kind: "MAPPED", nature: "DEBIT", types: A, note: "9", map: [r("CLOSING_STOCK_BS"), s("AG001/AS003")] },
  { st: "BS", code: "BS.CA.REC", parent: "BS.CA", label: "Trade Receivables", kind: "MAPPED", nature: "DEBIT", types: A, note: "11", drill: "LEDGER", map: [s("AG001/AS004")] },
  { st: "BS", code: "BS.CA.CASH", parent: "BS.CA", label: "Cash and Cash Equivalents", kind: "MAPPED", nature: "DEBIT", types: A, role: "CASH_AND_EQUIVALENTS", note: "10", drill: "LEDGER",
    map: [{ flag: "IS_CASH_OR_BANK" }, s("AG001/AS001"), s("AG001/AS002")] },
  { st: "BS", code: "BS.CA.PRE", parent: "BS.CA", label: "Prepayments", kind: "MAPPED", nature: "DEBIT", types: A, note: "8.2", map: [s("AG001/AS009")] },
  { st: "BS", code: "BS.CA.OTH", parent: "BS.CA", label: "Other Current Assets", kind: "MAPPED", nature: "DEBIT", types: A, note: "8.3", drill: "SUBGROUP", map: [g("AG001"), g("AG012")] },
  { st: "BS", code: "BS.TA", label: "Total Assets", kind: "COMPUTED", role: "TOTAL_ASSETS", showZero: true, terms: [[1, "BS.NCA"], [1, "BS.CA"]] },

  { st: "BS", code: "BS.EQ", label: "Equity", kind: "COMPUTED", role: "TOTAL_EQUITY", showZero: true, terms: [[1, "BS.EQ.CAP"], [1, "BS.EQ.RES"]] },
  { st: "BS", code: "BS.EQ.CAP", parent: "BS.EQ", label: "Share / Owner's Capital", kind: "MAPPED", nature: "CREDIT", types: Q, note: "12", drill: "SUBGROUP", map: [g("AG004")] },
  // Drawings are a debit inside equity; the GL Setup Profit & Loss ledger carries the year's result (the report folds it in), so all three net here.
  { st: "BS", code: "BS.EQ.RES", parent: "BS.EQ", label: "Reserves & Surplus", kind: "MAPPED", nature: "CREDIT", types: Q, note: "14", drill: "SUBGROUP",
    map: [g("AG011"), s("AG004/AS005"), s("AG004/AS002"), r("PROFIT_AND_LOSS")] },
  { st: "BS", code: "BS.NCL", label: "Non-Current Liabilities", kind: "COMPUTED", role: "TOTAL_NONCURRENT_LIABILITIES", showZero: true,
    terms: [[1, "BS.NCL.LTB"], [1, "BS.NCL.LEA"], [1, "BS.NCL.OTH"]] },
  { st: "BS", code: "BS.NCL.LTB", parent: "BS.NCL", label: "Long-term Borrowings", kind: "MAPPED", nature: "CREDIT", types: L, note: "15", drill: "LEDGER",
    map: [s("AG009/AS001"), s("AG009/AS002"), s("AG009/AS003")] },
  { st: "BS", code: "BS.NCL.LEA", parent: "BS.NCL", label: "Lease Liabilities", kind: "MAPPED", nature: "CREDIT", types: L, note: "16.1", map: [s("AG009/AS004")] },
  { st: "BS", code: "BS.NCL.OTH", parent: "BS.NCL", label: "Other Non-Current Liabilities", kind: "MAPPED", nature: "CREDIT", types: L, note: "17", drill: "SUBGROUP", map: [g("AG009")] },
  { st: "BS", code: "BS.CL", label: "Current Liabilities", kind: "COMPUTED", role: "TOTAL_CURRENT_LIABILITIES", showZero: true,
    terms: [[1, "BS.CL.TP"], [1, "BS.CL.STB"], [1, "BS.CL.PRO"], [1, "BS.CL.OTH"]] },
  { st: "BS", code: "BS.CL.TP", parent: "BS.CL", label: "Trade Payables", kind: "MAPPED", nature: "CREDIT", types: L, note: "18", drill: "LEDGER", map: [s("AG003/AS001")] },
  { st: "BS", code: "BS.CL.STB", parent: "BS.CL", label: "Short-term Borrowings", kind: "MAPPED", nature: "CREDIT", types: L, note: "19", map: [s("AG003/AS005")] },
  { st: "BS", code: "BS.CL.PRO", parent: "BS.CL", label: "Provisions", kind: "MAPPED", nature: "CREDIT", types: L, drill: "SUBGROUP", map: [g("AG010")] },
  { st: "BS", code: "BS.CL.OTH", parent: "BS.CL", label: "Other Current Liabilities", kind: "MAPPED", nature: "CREDIT", types: L, note: "20", drill: "SUBGROUP", map: [g("AG003")] },
  { st: "BS", code: "BS.TEL", label: "Total Equity and Liabilities", kind: "COMPUTED", role: "TOTAL_EQUITY_AND_LIABILITIES", showZero: true,
    terms: [[1, "BS.EQ"], [1, "BS.NCL"], [1, "BS.CL"]] },
];

/**
 * Turn the declarative lines into a template definition. `resolve` maps a code selector to this company's real IDs, or null when the
 * company's chart has no such group/subgroup (a new company starts with a small chart); such selectors are simply left out.
 */
export function buildNfrsSmeDefinition(resolve: (selector: SeedSelector) => SeedTarget | null): TemplateDefinition {
  const def: TemplateDefinition = { lines: [], formulas: [], mappings: [] };
  const order = { PL: 0, BS: 0 };
  for (const line of NFRS_SME_LINES) {
    const sortOrder = (order[line.st] += 10);
    def.lines.push({
      statement: line.st, code: line.code, label: line.label, parentCode: line.parent ?? null, sortOrder, lineType: line.kind,
      nature: line.kind === "MAPPED" ? line.nature ?? null : null, role: line.role ?? null,
      allowedTypes: line.kind === "MAPPED" ? line.types ?? [] : [], noteNo: line.note ?? null,
      drillDepth: line.drill ?? "NONE", showWhenZero: line.showZero ?? false,
    });
    (line.terms ?? []).forEach(([sign, termCode], i) => def.formulas.push({ statement: line.st, lineCode: line.code, termCode, sign, sortOrder: (i + 1) * 10 }));
    (line.map ?? []).forEach((selector, i) => {
      const target = resolve(selector);
      if (target) def.mappings.push({ statement: line.st, lineCode: line.code, sortOrder: (i + 1) * 10, ...target });
    });
  }
  return def;
}
