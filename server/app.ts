import "dotenv/config";
import { toNodeHandler } from "better-auth/node";
import express, { type NextFunction, type Request, type Response } from "express";
import cors from "cors";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { db } from "./db";
import { auth, requireSession } from "./auth";
import { requireAccess } from "./access";
import { accountRouter } from "./routes/account";
import { contextRouter } from "./routes/context";
import { companiesRouter } from "./routes/companies";
import { masterRouters } from "./masters";
import { openingBalanceRouter } from "./routes/openingBalance";
import { openingBillRouter } from "./routes/openingBill";
import { stockOpeningRouter } from "./routes/stockOpening";
import { purchaseRouter } from "./routes/purchase";
import { salesRouter } from "./routes/sales";
import { returnsRouter } from "./routes/returns";
import { registerLinesRouter } from "./routes/registerLines";
import { journalVoucherRouter } from "./routes/journalVoucher";
import { financialNotesRouter } from "./routes/financialNotes";
import { cashBankVoucherRouter } from "./routes/cashBankVoucher";
import { accountBalancesRouter } from "./routes/accountBalances";
import { accountPeekRouter } from "./routes/accountPeek";
import { dayBookRouter } from "./routes/dayBook";
import { ledgerReportRouter } from "./routes/ledgerReport";
import { financialReportsRouter } from "./routes/financialReports";
import { statementTemplatesRouter } from "./routes/statementTemplates";
import { cashFlowClassesRouter } from "./routes/cashFlowClasses";
import { auditRouter } from "./routes/audit";
import { ledgerReassignRouter } from "./routes/ledgerReassign";
import { stockRouter } from "./routes/stock";
import { stockEntryRouter } from "./routes/stockEntry";
import { bomRouter } from "./routes/bom";
import { vatRegisterRouter } from "./routes/vatRegister";
import { periodLockRouter } from "./routes/periodLock";
import { codeRulesRouter } from "./routes/codeRules";
import { numberSeriesRouter } from "./routes/numberSeries";
import { glSetupRouter } from "./routes/glSetup";
import { copyMastersRouter } from "./routes/copyMasters";
import { entryControlRouter } from "./routes/entryControl";
import { productGlDefaultsRouter } from "./routes/productGlDefaults";
import { yearEndCloseRouter } from "./routes/yearEndClose";
import { bankReconciliationRouter } from "./routes/bankReconciliation";
import { chequeRouter } from "./routes/cheque";
import { fixedAssetRouter } from "./routes/fixedAsset";
import { HttpError, pgError, wrap } from "./routes/_util";
import { isTrashed } from "./services/companyTrash";

export const app = express();
// CORS: off by default. The React app is served by this server in production and proxied by Vite in development, so it is same-origin and
// needs none. To allow another origin, list it: CORS_ORIGIN=https://erp.example.com,https://other.example.com
const corsOrigins = (process.env.CORS_ORIGIN ?? "").split(",").map((o) => o.trim()).filter(Boolean);
if (corsOrigins.length) app.use(cors({ origin: corsOrigins }));
// Better Auth reads the raw request, so it is mounted before the JSON parser.
app.all("/api/auth/*", toNodeHandler(auth));
// 5 MB: a stock opening save may carry up to 5000 rows (the 100 KB default refused a few thousand; ERP-017).
app.use(express.json({ limit: "5mb" }));
// Keep a small amount of production evidence before adding heavier caching or summary tables.
app.use((req, res, next) => {
  const started = performance.now();
  // TEMP-PERF: send server time to the browser, and log every API call. Remove this block and the log line below.
  const writeHead = res.writeHead;
  res.writeHead = function (this: Response, ...args: any[]) {
    this.setHeader("Server-Timing", `app;dur=${(performance.now() - started).toFixed(1)}`);
    return (writeHead as any).apply(this, args);
  } as typeof res.writeHead;
  res.on("finish", () => {
    if (req.originalUrl.startsWith("/api/")) console.log(`[perf-api] ${req.method} ${req.originalUrl} ${res.statusCode} ${Math.round(performance.now() - started)}ms`); // TEMP-PERF
    const elapsed = performance.now() - started;
    if (elapsed >= 750 && req.path.startsWith("/api/")) {
      console.warn(`[slow-api] ${req.method} ${req.originalUrl} ${res.statusCode} ${Math.round(elapsed)}ms`);
    }
  });
  next();
});

app.get("/api/health", async (_req, res) => {
  try {
    await db.execute(sql`select 1`);
    res.json({ ok: true });
  } catch (e) {
    console.error(e); // details stay in the server log, not in the answer
    res.status(500).json({ ok: false, message: "Database not reachable" });
  }
});
app.use("/api", wrap(requireSession));
app.use("/api/account", accountRouter); // about users, not a company
app.use("/api", wrap(requireAccess));
// A company in the Trash is closed: no screen or API call can read or change its data until it is restored.
app.use("/api", wrap(async (req, res, next) => {
  const id = Number(req.query.companyId ?? req.body?.companyId);
  if (Number.isInteger(id) && id > 0 && id <= 2_000_000_000 && (await isTrashed(id)))
    return void res.status(409).json({ message: "This company is in the Trash. Restore it first." });
  next();
}));
app.use("/api/context", contextRouter);
app.use("/api/companies", companiesRouter);
app.use("/api/register-lines", registerLinesRouter);
app.use("/api/opening-balance", openingBalanceRouter);
app.use("/api/opening-bills", openingBillRouter);
app.use("/api/stock-opening", stockOpeningRouter);
app.use("/api/purchase", purchaseRouter);
app.use("/api/sales", salesRouter);
app.use("/api/returns", returnsRouter);
app.use("/api/journal-vouchers", journalVoucherRouter);
app.use("/api/financial-notes", financialNotesRouter);
app.use("/api/cash-bank-vouchers", cashBankVoucherRouter);
app.use("/api/account-balances", accountBalancesRouter);
app.use("/api/account-peek", accountPeekRouter);
app.use("/api/ledger-report", ledgerReportRouter);
app.use("/api/day-book", dayBookRouter);
app.use("/api/financial-reports", financialReportsRouter);
app.use("/api/statement-templates", statementTemplatesRouter);
app.use("/api/cash-flow-classes", cashFlowClassesRouter);
app.use("/api/audit", auditRouter);
app.use("/api/ledger-reassign", ledgerReassignRouter);
app.use("/api/stock", stockRouter);
app.use("/api/stock-entries", stockEntryRouter);
app.use("/api/boms", bomRouter);
app.use("/api/vat-registers", vatRegisterRouter);
app.use("/api/period-lock", periodLockRouter);
app.use("/api/code-rules", codeRulesRouter);
app.use("/api/number-series", numberSeriesRouter);
app.use("/api/gl-setup", glSetupRouter);
app.use("/api/copy-masters", copyMastersRouter);
app.use("/api/entry-control", entryControlRouter);
app.use("/api/product-gl-defaults", productGlDefaultsRouter);
app.use("/api/year-end-close", yearEndCloseRouter);
app.use("/api/bank-reconciliation", bankReconciliationRouter);
app.use("/api/cheques", chequeRouter);
app.use("/api/fixed-assets", fixedAssetRouter);
for (const { key, router } of masterRouters) app.use(`/api/masters/${key}`, router);

// Production: build ki hui React app yahin se serve hoti hai (npm run build && npm start)
const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../dist");
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^\/(?!api).*/, (_req, res) => res.sendFile(path.join(dist, "index.html")));
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  // The body parser's own errors carry a type: too large -> 413, not valid JSON -> 400 (they used to fall through to a 500).
  const parserType = (err as { type?: unknown } | null)?.type;
  if (parserType === "entity.too.large") return res.status(413).json({ message: "The request is too large." });
  if (parserType === "entity.parse.failed" || parserType === "encoding.unsupported" || parserType === "charset.unsupported")
    return res.status(400).json({ message: "The request body is not valid JSON." });
  if (err instanceof HttpError) return res.status(err.status).json({ message: err.message, field: err.field, code: err.code });
  // A rule the DATABASE refused. Routes normally pre-check, so this is the safety net (races, new code paths). The answer is built from
  // the Postgres code, never from drizzle's wrapper message (that one is the SQL text and its parameters).
  const pg = pgError(err);
  if (pg) {
    // Postgres unique violation (race condition me DB index pakad leta hai)
    if (pg.code === "23505") {
      // A name index (e.g. GeneralLedger_companyId_name_key) is named in the message; any other unique index keeps the general one.
      const index = (pg as { constraint_name?: string }).constraint_name ?? "";
      if (/_(name|description)_key$/.test(index)) return res.status(409).json({ message: "That name already exists in this company.", field: "name" });
      return res.status(409).json({ message: "Duplicate value: code or description already exists." });
    }
    // Foreign key: deleting something that is used elsewhere, or saving a row whose linked record is missing
    if (pg.code === "23503")
      return res.status(409).json({
        message: req.method === "DELETE" ? "Cannot delete: this record is used elsewhere." : "A linked record does not exist or can no longer be used.",
      });
    // Check constraint or trigger (e.g. the company-integrity rules): the rule's own message is written for people
    if (pg.code === "23514") return res.status(409).json({ message: pg.message });
  }
  // Anything else: details go to the server log only, never to the client (no SQL text, no parameters, no stack)
  console.error(err);
  res.status(500).json({ message: "Server error" });
}
app.use(errorHandler);
