import { pgEnum } from "drizzle-orm/pg-core";

// Postgres type names match what Prisma created ("AccountType", etc.)

export const accountTypeEnum = pgEnum("AccountType", [
  "ASSET",
  "LIABILITY",
  "EQUITY",
  "REVENUE",
  "EXPENSE",
]);

export const normalBalanceEnum = pgEnum("NormalBalance", ["DEBIT", "CREDIT"]);

export const glTypeEnum = pgEnum("GLType", [
  "CUSTOMER",
  "VENDOR",
  "BOTH",
  "OTHER",
]);

export const auditActionEnum = pgEnum("AuditAction", [
  "INSERT",
  "UPDATE",
  "DELETE",
]);

export const documentTypeEnum = pgEnum("DocumentType", [
  "CASH_BANK_VOUCHER",
  "JOURNAL_VOUCHER",
  "SALES_INVOICE",
  "PURCHASE_BILL",
]);

export const calendarPreferenceEnum = pgEnum("CalendarPreference", [
  "BS",
  "AD",
]);

export const instrumentTypeEnum = pgEnum("InstrumentType", [
  "CHEQUE",
  "RTGS",
  "ONLINE_TRANSFER",
  "OTHER",
]);

export const businessTypeEnum = pgEnum("BusinessType", [
  "SOLE_PROPRIETORSHIP",
  "PARTNERSHIP",
  "PRIVATE_LIMITED",
  "PUBLIC_LIMITED",
  "OTHER",
]);

// Access level a user has within a company. Simple enum on purpose —
// fine-grained per-screen permissions are out of scope until needed.
export const companyRoleEnum = pgEnum("CompanyRole", [
  "ADMIN",
  "ACCOUNTANT",
  "VIEWER",
]);

export const productTypeEnum = pgEnum("ProductType", [
  "STOCK",
  "NON_STOCK",
  "SERVICE",
  "FIXED_ASSET",
  "BUNDLE",
]);

// Which document a stock movement comes from. Purchase documents write IN rows, sales documents (later) write OUT rows.
export const stockSourceTypeEnum = pgEnum("StockSourceType", ["PURCHASE_CHALLAN", "PURCHASE_BILL", "SALES_CHALLAN", "SALES_INVOICE", "OPENING_STOCK", "SALES_RETURN", "PURCHASE_RETURN", "STOCK_ENTRY"]);

// Stock entries: documents that only move or correct quantities (no ledger posting, the books are periodic).
export const stockEntryTypeEnum = pgEnum("StockEntryType", ["TRANSFER", "ADJUSTMENT", "ISSUE", "CONSUMPTION", "ISSUE_RETURN", "FINISHED_GOODS", "PHYSICAL"]);
export const stockAdjustmentDirectionEnum = pgEnum("StockAdjustmentDirection", ["INCREASE", "DECREASE"]);
export const stockAdjustmentReasonEnum = pgEnum("StockAdjustmentReason", ["PHYSICAL_COUNT", "DAMAGED", "EXPIRED", "WASTAGE", "LOST_OR_STOLEN", "FOUND", "OTHER"]);

export const valuationMethodEnum = pgEnum("ValuationMethod", [
  "FIFO",
  "WEIGHTED_AVERAGE",
  "STANDARD_COST",
]);

export const depreciationMethodEnum = pgEnum("DepreciationMethod", [
  "STRAIGHT_LINE",
  "WRITTEN_DOWN_VALUE",
]);

// ============================================================
// BILLING TERMS (purchase & sales share these enums, not tables)
// ============================================================

// How a Round Off term brings the document total to a whole rupee: to the nearest rupee (half rounds up), always up (ceiling) or always down (floor).
export const roundingMethodEnum = pgEnum("RoundingMethod", ["NEAREST", "UP", "DOWN"]);

export const billingTermCategoryEnum = pgEnum("BillingTermCategory", [
  "GENERAL",
  "COSTING",
  "ROUNDED",
]);

// Fixed in the term master; users cannot flip it on a document.
export const billingTermNatureEnum = pgEnum("BillingTermNature", [
  "ADDITIVE",
  "DEDUCTIVE",
]);

// Users may switch between % and amount while entering a term on a document.
export const billingCalcTypeEnum = pgEnum("BillingCalcType", [
  "PERCENT",
  "AMOUNT",
]);

// What a percentage is applied to. Chosen once, in the term master.
//   ITEM_VALUE    - gross value of the item line(s)
//   RUNNING_TOTAL - items plus all earlier terms (by sequence)
//   SINGLE_TERM   - the result of one specific earlier term (baseTermId)
export const billingCalcBaseEnum = pgEnum("BillingCalcBase", [
  "ITEM_VALUE",
  "RUNNING_TOTAL",
  "SINGLE_TERM",
]);

export const billingAllocationBasisEnum = pgEnum("BillingAllocationBasis", [
  "QUANTITY",
  "VALUE",
]);

// Explicit tax meaning keeps VAT reporting and landed-cost treatment independent of names or ledgers.
export const billingVatTreatmentEnum = pgEnum("BillingVatTreatment", [
  "NONE",
  "INPUT_VAT",
  "OUTPUT_VAT",
  "IMPORT_INPUT_VAT",
  "NON_RECOVERABLE_VAT",
]);

export const purchaseTermDocTypeEnum = pgEnum("PurchaseTermDocType", [
  "PURCHASE_ORDER",
  "PURCHASE_BILL",
  "PURCHASE_RETURN",
]);

export const salesTermDocTypeEnum = pgEnum("SalesTermDocType", [
  "SALES_ORDER",
  "SALES_INVOICE",
  "SALES_RETURN",
]);

// ============================================================
// PURCHASE BILL
// ============================================================

// Domestic or import purchase, chosen when the bill is issued. (The legacy
// "Taxable Capital" option is gone: capital is now PurchaseType.)
export const purchaseInvoiceTypeEnum = pgEnum("PurchaseInvoiceType", [
  "LOCAL",
  "IMPORT",
]);

// What was bought. Drives the VAT purchase book (goods vs service, capital vs
// other) and which GL / valuation rules apply. Separate from invoiceType
// (Local / Import) on purpose: an import can be goods or services, capital or not.
export const salesInvoiceTypeEnum = pgEnum("SalesInvoiceType", ["LOCAL", "EXPORT"]);
export const salesTypeEnum = pgEnum("SalesType", ["GOODS_SALES", "SERVICE_SALES"]);

export const purchaseTypeEnum = pgEnum("PurchaseType", [
  "GOODS_PURCHASE_OTHERS",
  "GOODS_PURCHASE_CAPITAL",
  "SERVICE_PURCHASE_OTHERS",
  "SERVICE_PURCHASE_CAPITAL",
]);

// How imported goods reached Nepal (Import/Transport tab).
export const importTransportModeEnum = pgEnum("ImportTransportMode", [
  "ROAD",
  "AIR",
  "RAIL",
  "OTHER",
]);

// ============================================================
// PURCHASE ORDER
// ============================================================

// Lifecycle of an order. "Fully received" / "fully billed" are NOT states:
// they are derived from challan and bill quantities, so they cannot drift.
//   DRAFT     - being keyed in, freely editable
//   APPROVED  - sent to the vendor; lines are locked (service layer)
//   CLOSED    - finished (received/billed, or short-closed by the user)
//   CANCELLED - withdrawn before it was fulfilled
export const purchaseOrderStatusEnum = pgEnum("PurchaseOrderStatus", [
  "DRAFT",
  "APPROVED",
  "CLOSED",
  "CANCELLED",
]);

// User-designed financial statement templates and their mappings.
export const statementKindEnum = pgEnum("StatementKind", ["PL", "BS", "CFS", "SCOE"]);
export const statementLineTypeEnum = pgEnum("StatementLineType", ["HEADING", "MAPPED", "COMPUTED"]);
export const statementLineNatureEnum = pgEnum("StatementLineNature", ["DEBIT", "CREDIT"]);
export const statementDrillDepthEnum = pgEnum("StatementDrillDepth", ["NONE", "GROUP", "SUBGROUP", "LEDGER"]);
export const statementLineAxisEnum = pgEnum("StatementLineAxis", ["LINE", "ROW", "COLUMN"]);
export const statementCfsSourceEnum = pgEnum("StatementCfsSource", ["BS_MOVEMENT", "PL_ADDBACK", "CASH_FLAG"]);
export const statementMovementKindEnum = pgEnum("StatementMovementKind", [
  "DRAWINGS", "DIVIDENDS", "CAPITAL_INTRODUCED", "TRANSFER", "OTHER",
]);
export const statementAccountFlagEnum = pgEnum("StatementAccountFlag", ["IS_CASH_OR_BANK"]);
