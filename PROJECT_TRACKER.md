# NAMO ERP — PROJECT TRACKER

> Continuity document. Code and verified behavior outrank this file. Re-verify before trusting any status.
> No secrets are recorded here.

---

## A. Project identity

| Item | Value |
|---|---|
| Repository | https://github.com/escorpyy/namo |
| Default branch | `main` (verified via `origin/HEAD`) |
| Active dev branch | `main`. Remote also lists `claude/purchase-bill-schema` (merged via PR #2; can be deleted). Owner commits straight to `main` |
| Frontend | React 18 + Vite 5 + Tailwind 3 + TypeScript 5 |
| Backend | Express 4 + TypeScript (run with `tsx`) |
| Database / ORM | PostgreSQL 16 + Drizzle ORM 0.44.7 (committed migrations in `drizzle/`, applied with `pnpm db:migrate`; `db:push` only for throw-away experiments) |
| Validation | zod, driven by `shared/masters.ts` (single source for UI + server) |
| Deployment | None found. `npm run build && npm start` serves `dist/` from Express. `docker-compose.yml` = local Postgres only |
| Release / milestone | None established (package version 0.1.0) |
| Last actual audit | 2026-11-17 (session 21: Sales Invoice completed and pushed; account side panel pushed. Fresh PostgreSQL 16: `pnpm test:db` 894/894 tests in 56 files; typecheck clean; Drizzle metadata matches migrations 0028–0032. Manual UI verification and owner dev-DB migration remain open.) |

---

## B. Current project state

- **Returns (2026-11-30):** Transactions > Sales Return / Purchase Return. A purchase return against a bill is a `PurchaseBill` (`returnOfBillId`); sales returns (with or without an invoice) and purchase returns without a bill are `ReturnNote` (migration 0061), posted at once, undone by reversal. Open: return reports / printouts; a later term or product ledger change does not move posted `ReturnNote` vouchers; goods never bought or opened in this system have no cost and are flagged in Stock Valuation; productwise terms cannot be used on a return without a bill.

- **Latest inspected application commit:** `10e90a5` (Sales Invoice tests), pushed to GitHub `main`. Earlier this session: `1d580ca` (account side panel on Journal and Cash/Bank vouchers) and `ed27247` (Sales Invoice schema, migrations, wiring).
- **Branch:** `main`
- **Working tree (session 21):** clean; Sales Invoice MVP, shared voucher writer and migrations 0028–0029 are on GitHub `main`.
- **Package manager:** pnpm (owner's choice). `package-lock.json` removed in the ERP-004 changes.
- **Phase:** Purchase documents and import assessments remain implemented. A direct Sales Invoice MVP now covers draft/save, terms, balanced journal posting and reversal through schema, DB guards, service, API and React screen. Periodic inventory accounting remains in effect; stock movements/COGS, deliveries, returns, tax reports and receivables settlement are outside this MVP. Authentication is absent. Fresh-DB migration and DB-backed tests now pass (session 21); manual UI checks, owner dev-DB migration and GitHub Actions verification remain open.

### Verified complete (session 6 evidence in section G; earlier items from sessions 1-5)
- Master CRUD engine + the 22 master screens' API layer starts and serves (health, list, create, validation, delete guard exercised for the two term masters only; other masters not re-tested this session).
- Purchase Term / Sales Term masters (after ERP-001 fix); both screens confirmed in the browser by the owner (2026-10-22).
- (Session 8; committed as `1079c7d`; **re-verified on the pushed commit in session 9**) ERP-018: database constraint errors answer a clear 409 and nothing else leaks SQL; **421/421 tests pass twice in a row** (18 files; session 9 re-ran drift check, build and the suite on `1079c7d`). Evidence in section G.
- (Session 7) `69b5559`: migrations 0000-0006 apply on an empty DB, seed runs, `drizzle-kit generate` reports no drift, `pnpm build` succeeds, 411/411 tests pass, twice in a row (17 files).
- (Session 7) Purchase service **as exercised by its own tests**: draft pricing, landed cost, order -> challan -> bill quantity control, posting with Dr = Cr, immutability after posting, reversal, additional bills. 32 service + 15 calculation + 26 order/challan DB + 21 bill DB tests pass. Not mutation-checked (see G).
- (Session 5) API tests now cover Product (31), Stock Opening + reconciliation (44), Sub Ledger (11), Users + User Access (14), Company / Branch / Fiscal Year (26); evidence in section G.

### Partially implemented
- **Purchase documents and import landed costing:** Purchase Order -> Challan -> Bill screens and services remain in place. Migrations 0013–0016 add linked supplier service-cost sources, CIF versus landed-only treatment, a dedicated customs/excise assessment, immutable line valuation snapshots and database guards. CIF uses eligible tax-exclusive source invoices; assessed charges allocate by value or quantity. Periodic postings remain Dr Purchase / Cr Supplier; assessments now post a journal voucher (S14; supersedes S13) and are available for local and import goods bills. Latest full suite: 601/601 (migrations 0017-0018; see S14). **Gaps:** authentication/authorization (ERP-002); posted-bill edit workflow (ERP-026); period-end stock adjustment/reporting design; explicit mutation/concurrency tests (ERP-022); owner dev-DB migration, GitHub Actions and manual UI verification.
- Opening Balance grid: API tested (17 tests); UI **not** checked.
- Stock Opening grid + stock reconciliation: API tested (44 tests, session 5); UI **not** checked.
- Billing-terms schema: purchase forms consume document terms; Sales Invoice now consumes Sales Terms. Sales and purchase returns exist (see Returns below).
- **Sales Invoice MVP (session 21; pushed, DB-verified, manual UI pending):** Direct customer invoices support stock/non-stock/service lines (where a unit is configured), Sales Terms, number series, BS/AD dates, draft edits, posting to a balanced journal voucher, and reversal. Migration 0028 adds invoice tables; 0029 adds tenant/audit/reason/period-lock guards. `tests/service.salesInvoice.test.ts` (7 tests) covers pricing/posting/reversal, posted-invoice edit/delete/re-post refusals, reversal reason rule, the database change-reason guard on invoice/lines/terms, draft delete and company scoping, and the list state filter. Not yet tested for Sales Invoice: period lock, number-series/duplicate numbers.
- **Sales Invoice screen rebuilt on the shared document components (session 21):** `SalesInvoiceScreen.tsx` (entry tab) + `SalesInvoiceWorkspace.tsx` now use `DocWorkspace` (tab strip, list, search, status filter, shortcuts), `useDocScreen`, `DocShell`, `NumberField`, `HeadFields`, `LinesGrid` (new `sales` line kind: product, qty/alt unit, rate, amount) and `TermsGrid`, plus the live-totals component (`noun="invoice"`) driven by the shared pricing engine. Sales pick-lists are adapted to the purchase shape by `toPLookups`. Post and Reverse are buttons; reverse asks for a reason and a reversal date. Checked in the browser by keyboard: new → save → post → reverse. `tests/salesScreen.test.ts` covers the adapter and line payload.
- **Sales Invoice single-screen layout (session 21):** the entry tab fits one screen (checked at 1366×768): compact header band, lines grid filling the middle, an invoice-terms strip ("Assess terms") and a fixed totals/buttons footer. New reusable `components/purchase/TermsDialog.tsx` (`useTermsDialog`) handles document-wise and line-wise terms (per-line Term Amount cell; `LinesGrid` kind `sales` now supports it); the Purchase Bill now uses it too (its old copy was removed; ~190 lines less). F6 opens the customer panel: the shared `PeekPanel` with balance including this invoice, credit limit / room left (warns when over), last entries and the customer's recent invoices (`CustomerInvoices.tsx`; list filter `customerGLId`; lookups carry `creditLimit` / `creditDays`, credit days prefill due days).
- **Account side panel (session 21; pushed `1d580ca`):** F6 toggle panel beside Journal and Cash/Bank voucher entry showing the selected ledger's balance and recent entries (`GET /api/account-peek`, `src/components/PeekPanel.tsx`, `src/lib/peek.ts`); tests in `api.accountPeek`, `peek`, `peekPanel.render`.
- **Stock Issue Return and Finished Goods Receipt (2026-12-10; integrated 2026-12-12):** two more types on the Stock Entry engine (migration 0072: `ISSUE_RETURN` / `FINISHED_GOODS`, `StockEntry.issueEntryId`, `StockEntryLine.unitCost`). **Issue Return** is made against one confirmed, not-reversed Issue (picked on the screen, which fills the lines with what is still left to return): goods come back into a location, never more than the issue handed out less confirmed returns, per product and batch (checked on save and again on confirm); an issue cannot be reversed while a return stands against it; reversing a return frees its quantity. **Finished Goods Receipt** brings made goods into a location with a required unit cost on each line; that cost is the receipt cost in `stockValuation` (a stock entry line with a `unitCost` counts like a purchase receipt: weighted average, FIFO layer), so closing stock value includes made goods; reversing takes the goods and the cost out. Number series `STOCK_ISSUE_RETURN` / `STOCK_FINISHED_GOODS`, Entry Control modules of the same names. Tests: 4 more database tests (return caps, issue links, finished-goods cost and valuation, reversal when the goods are gone), 2 more screen tests. **Not yet checked in a browser.** The finished goods cost is typed in; deriving it from the materials issued or consumed (and a bill of materials) is the Production screen still to build.
- **Finished goods costing: materials + factory costs ("cost assessment part 2") (2026-12-11; integrated 2026-12-12):** replaces the typed unit cost on the Finished Goods Receipt (migration 0073). A receipt is now made out of **one confirmed issue** (`StockEntry.issueEntryId`; one active receipt per issue, enforced by a partial unique index and in the service). Confirming an **Issue** stores on each line the rate the goods were taken at (`StockEntryLine.consumedRate`, from the stock valuation on the issue date; empty when no cost was on record; it is deliberately not `unitCost`, which marks a receipt). The receipt has a **Factory costs** block (`StockEntryCost`: expense ledger + amount + note) and a live cost build-up: materials (issued less returned, at the consumed rate) + factory costs, spread over the quantity received, written to each line's `unitCost` at confirm (6 decimals); that is the receipt cost the valuation already uses. Refused at confirm when a material had no cost on record or there is nothing to cost. While a confirmed receipt stands its issue cannot be reversed and goods cannot be returned to it; reversing the receipt frees the issue. Nothing is posted to the ledger (periodic books); the ledger on each cost row is for the cost record and later reporting. **Stock Production was dropped** (this does the job). Allocation is by quantity across the receipt's lines; no bill of materials, by-products or wastage yet. Tests: rewritten receipt tests (cost build-up, returns netted, one issue per receipt, locks, refusals) and screen tests; browser-checked (10 issued at 110 + 100 labour over 5 = 240 each).
- **Service bills as factory costs (2026-12-12; patch integrated 2026-12-12; migration 0074):** wages, power, repairs and similar bills can be tagged to a finished goods receipt instead of typing the cost. On the receipt's Factory costs block, "Add service bill" lists posted, not reversed, plain `SERVICE_PURCHASE_OTHERS` bills of the branch that no other standing receipt uses and that are not tagged to an import goods bill; picking one adds a row (`StockEntryCost.purchaseBillId`) whose amount is the bill's amount without VAT (VAT stays claimable) and cannot be typed over; the ledger defaults from the service product's purchase ledger and can be changed. A bill feeds one standing receipt; checked on save and again on confirm; reversing the receipt gives the bill back; a bill cannot be reversed while a confirmed receipt uses it. The receipt is tagged from its own side, so the posted bill is never edited (the import-cost link is the other way round: it sits on the bill). Whole bill only; no part-allocation of one bill over several receipts yet. Tests: 1 more database test, screen tests extended; the picker was smoke-checked in the browser (no bills in the seed data, so a tagged flow was covered by the database test only).
- **Sidebar fix (2026-12-11):** the six stock screens were wired in `App.tsx` but not listed in the Sidebar's `CUSTOM_SCREENS`, so the menu said "not built yet"; added. The header date on the stock screens now uses the shared date input.
- **Stock Issue and Stock Consumption (2026-12-10; integrated 2026-12-12):** two more types on the Stock Entry engine (migration 0071: `ISSUE` / `CONSUMPTION` added to `StockEntryType`, new `issuedTo` column, widened type check). Both take goods out of one location on confirm and put them back on reverse; Issue must say who it is for (person, department or job), Consumption may say what it was used for. Same lifecycle, number series (`STOCK_ISSUE` / `STOCK_CONSUMPTION`) and Entry Control modules (remarks, zero-stock rule default BLOCK) as the other two; screens are the same shared component with a "Issued to" / "Used for" field. No ledger posting (periodic books); Issue records the consumed valuation rate for Finished Goods costing (see above), while Consumption does not book its cost. Tests: 3 more database tests, 1 more screen test. **Not yet checked in a browser.**
- **Physical Stock (2026-12-13):** counted-versus-book screen (Inventory > Physical Stock), a new `PHYSICAL` type on the Stock Entry engine (migration 0075: enum value, `StockEntryLine.bookQty`, zero counted quantity allowed). One location per count; "Load items" adds what the books hold there on the count date; each product (and batch) is counted once. A draft moves nothing; confirm re-reads the book quantity as on the count date and moves only the difference (surplus in, shortage out); reverse undoes it. Items not listed on the count are left untouched. Number series and Entry Control module `STOCK_PHYSICAL` (remarks; zero-stock rule, default BLOCK). Nothing posts to the ledger. Tests: 3 database tests, 1 screen test; save and confirm checked in a browser with demo data. **Owner to run `pnpm db:migrate`.** Not built: printable count sheet, blind count (hiding book quantity), count report.
- **Stock Transfer and Stock Adjustment (2026-12-08; integrated 2026-12-12):** first of the inventory entry screens, on one "Stock Entry" engine (`StockEntry` / `StockEntryLine`, migration 0070, `/api/stock-entries`) with a screen per type on the shared entry shell. Transfer moves goods from one location to another in the branch (OUT at From, IN at To; From may be empty); Adjustment raises or lowers stock at one location with a direction and a reason (physical count, damaged, expired, wastage, lost or stolen, found, other). Nothing posts to the ledger (periodic books); confirming writes `StockMovement` rows (source `STOCK_ENTRY`), reversing writes the opposite rows with a reason and a date in an open period. Draft -> Confirmed -> Reversed; confirmed entries are final. Number series `STOCK_TRANSFER` / `STOCK_ADJUSTMENT`, Entry Control modules of the same names (remarks, and a zero-stock rule that defaults to BLOCK). Tests: `service.stockEntry` (12, database), `stockEntry.screen` (8, form rules). **Not yet checked in a browser.** Still not built: inter-branch transfer, and per-line locations on a transfer. Finished Goods Receipt is costed from Issue plus factory costs; a separate Production screen was dropped (see above).
- **Import Cost Assessment on the shared entry shell (2026-12-06; already on main):** the last transaction screen outside the purchase-bill layout now uses `EntryFrame` / `useEntryShell` like the order, challans, Sales Invoice and returns. The two-step header → charges flow is gone: the wide header (assessment no, date, goods bill, reference) shows above the charge tabs and folds into a one-line summary once complete (Alt+Shift+H); the goods bill is the party field (Alt+Shift+V); the Vendor tab holds the source bill's vendor plus the Landed cost insights; Stock follows the product row in Product-wise; Ledger is the vendor ledger peek (Alt+Shift+G); remarks sit under the tabs. The goods-bill list and the saved assessment now return `vendorGLId` / `subLedgerId` (`importVendorGLId` / `importSubLedgerId` on the document). Tests: `assessment.entry.render` (new), two assertions added to `api.importAssessment`. **Not yet checked in a browser.** Still outstanding across the shell screens: `Ctrl+Shift+Enter` (post) and `Ctrl+Shift+C` (copy as new draft) exist only on the Purchase Bill; the saved-return view's Stock tab has no product to show. The `service.financialNotes` PostgreSQL integration test assertion and transaction options were corrected in the 2026-12-12 patch series.
- Accounting hierarchy: tables exist for Account Group → Sub Group → General Ledger → Sub Ledger; "Master Account" (Asset/Liability/Equity/Revenue/Expense) appears to be an enum on Account Group, not a table (**verify**).

### Confirmed missing
- Authentication, authorization, tenant isolation.
- Journal Voucher (ERP-005) and Cash/Bank Voucher (ERP-006) services, routes, screens, and migrations 0025-0026 are included; Purchase Bills and Sales Invoices now share the extracted voucher writer. Dr = Cr is enforced at commit (ERP-016, migration 0007); ERP-024 migrations 0008-0010 audit selected financial tables, refuse direct AuditLog INSERTs and require reasons for covered posted-document changes. Company lock and password override are implemented (ERP-025), but the standalone journal/cash-bank services still need `guardPeriod` integration; S9 allows edits in open periods. Sales DB behavior and migrations 0028–0029 remain unverified on PostgreSQL.
- Purchase documents have services, API routes, UI screens and earlier DB/API tests, but the screens have not been manually re-verified. Sales Invoice is implemented as an MVP as noted above; stock movements/COGS, Tax/VAT reports and Depreciation remain missing.
- Reports (Trial Balance, P&L, Balance Sheet, Ledger).
- Audit trail: **parts 1 and 2 pushed** (`b7f4882`, `f6e6714`, plus hardening `351989c`; migrations 0008-0010). A database trigger logs INSERT / UPDATE / DELETE for vouchers and lines, purchase bills / lines / import detail / terms / allocations, and opening balances, with company, caller-supplied user, and reason. UPDATE, DELETE, TRUNCATE and direct INSERT on `AuditLog` are refused. A non-blank reason is required for INSERTs into an already-posted document and for changes/deletes of posted rows; the purchase service scopes initial child inserts to an exact table/parent so posting/reversal still works. `GET /api/audit` validates PostgreSQL integer ranges and rejects repeated query parameters. **Remaining:** caller-supplied identity is unauthenticated (ERP-002); database-owner/superuser privileges can bypass triggers; a log screen; ERP-026 must pass the reason when it adds posted-bill editing; orders / challans / stock openings are not audited; history before 0008 does not exist. The landed-cost-only exception is deliberately broad: any SQL caller changing only `allocatedTermAmount`, `landedAmount`, and `landedRate` on `PurchaseBillLine` is exempt from a reason.
- Company lock (closing) date: **added by ERP-025 (session 18 patch, migration 0011, `CompanyLock`; decision S12).** Still missing: a screen for it, the admin-permission override (needs ERP-002), and a defined relation to the year-level `FiscalYear.isClosed` (ERP-007).
- Fiscal-year close workflow; closed-period posting control.
- Linting, deployment config, backup/restore procedure. (Tests + CI exist: ERP-004; migrations are committed: ERP-003.)

### Blockers and risks
- **Risk (confirmed; owner chose to defer login on 2026-10-20 — ERP-002):** No auth. The purchase routes also accept `companyId` and `userId` from the request body/query; there is no user-to-company or role authorization. Do not expose this app on a shared network or cloud with real data until ERP-002 is done. Existing opening-balance routes likewise trust caller-supplied company/user identifiers.
- **ERP-024 audit-trail caveat (reviewed session 15; part 2 and follow-up hardening completed in session 17):** the earlier review findings are addressed: direct AuditLog INSERTs are refused (`AuditLog_insert_guard`, migration 0010, uses `pg_trigger_depth()`); `inActorTx` restores caller user/reason after nested service calls; opening-balance routes reject unknown/inactive users; posted-child INSERTs and inbound re-parenting now require a reason unless the exact child-table/parent creation scope is active; audit filters reject overflow and duplicate parameters. **Still true:** the runtime DB role is not separated from the trigger owner, so a superuser or privileged role can bypass triggers (including `session_replication_role = replica`, used by purchase API test cleanup). The landed-cost-only exemption is a deliberate broad policy carve-out, not system-only. Do not call the log tamper-proof against database-owner access.
- **Resolved by ERP-003 (committed `7547005`):** migrations are committed (`drizzle/0000_baseline.sql`, `0001_account_company_integrity.sql` + `meta/`); `drizzle/` is no longer gitignored; `pnpm db:migrate` / `db:baseline` / CI drift check added. **Owner's dev DB (2026-10-22): `pnpm db:baseline` refused with "Migration history already exists; nothing to baseline" (exit code 1 is how that script reports a refusal; it changes nothing), so the DB already had migration history; `pnpm db:migrate` then reported "Migrations applied".**
- **Resolved by ERP-003 (committed `7547005`):** the account-hierarchy company invariant (`GeneralLedger.companyId` = its Account Group's company; parent ledger same company) is now enforced by 3 DB triggers. Before the fix the DB accepted such rows (proven by 6 failing tests); the API already rejected them ("Sub Group not found in this company"), so the master screens were never exposed.
- **Resolved by ERP-015 (committed `7547005`):** the cross-company gap on the other tables (e.g. `OpeningBalance` accepted `companyId=2` pointing at a company-1 ledger) is closed for all 41 registered tables / 68 links by one registry-driven trigger; a record's company can no longer change. Voucher posting now exists in the purchase-bill service, voucher balance (Dr = Cr) is DB-enforced from migration 0007 (ERP-016, session 12).
- **Mitigated (ERP-004):** `main` was non-compiling across 6 commits without anyone being alerted. Tests + CI now cover this (first CI run, on `0fd03ab`, green).
- **Risk (code-read, NOT reproduced):** `server/routes/openingBalance.ts` checks "locked/closed" before its write transaction (PUT) and computes balance before setting the lock (POST /lock), without row locking, so a concurrent save and lock could interleave (ERP-012).
- **Latent (confirmed by test):** `toCents` truncates beyond 2 decimals while `mulRound2` rounds half-up (`shared/decimal.ts`). Today `toCents` only sees 2-decimal strings (`stockRecon.ts`), so no live effect (ERP-011).
- **Resolved by ERP-018 (session 8; committed `1079c7d`):** database errors used to answer HTTP 500 with the SQL text and parameters because the handler read `err.code`, while drizzle-orm 0.44.7 puts the Postgres code on `err.cause.code`. Now `pgError()` (`server/routes/_util.ts`) finds the real `PostgresError` through `.cause` and `errorHandler` (`server/app.ts`) maps 23505 / 23503 / 23514 to 409 using the Postgres code and its clean message; every other error answers a generic `{message: "Server error"}` 500 (full error only in the server log). 10 new tests (`tests/api.dbErrors.test.ts`), the old `it.fails` became a plain test; 5 mutation checks caught. **Behaviour changes to know about:** (a) unknown 500s no longer carry the real message (the UI just shows `data.message`, so it will say "Server error"); (b) a foreign-key failure on a non-DELETE request now says "A linked record does not exist or can no longer be used." instead of the misleading "Cannot delete"; (c) an object with a `code` of 23505 that is not a `PostgresError` is no longer treated as a duplicate (the old handler did).
- **Defect (reproduced session 5, STILL PRESENT in `dbf5b4b`: `server/app.ts` line 17 is a bare `express.json()` — ERP-017; session 8 note: oversize and malformed-JSON body errors still answer 500, now with the generic message instead of the parser's text):** `PUT /api/stock-opening` has a 5000-row limit that can never trigger: `express.json()` keeps its 100 KB default (about 1,300 minimal rows; fewer with batch/expiry) and an oversized body is answered 500 (same handler gap). Saving a few thousand stock lines in one go fails with a server error.
- **Observation:** 22 master list endpoints took ~4 s total in the AI sandbox but ~1.3 s on the owner's machine (his `pnpm test:db` output). Probably a slow sandbox, not a defect; ERP-013 downgraded to "measure only if it shows up in real use".
- **Resolved by ERP-003 (committed `7547005`):** that FK now has an explicit short name (`PurchaseDocTermAlloc_documentTermId_fk`); no identifier in the migrations exceeds 63 chars (scanned).
- **Resolved in ERP-004 changes:** single lockfile (`pnpm-lock.yaml`); README now says pnpm; `pnpm-workspace.yaml` `allowBuilds` placeholder set (`esbuild: true`) because a fresh/CI `pnpm install` failed on it.

---

- **Risk (new, session 6):** the Purchase Bill tables rely on a polymorphic link (`PurchaseDocumentTerm.documentType` + `documentId`, no foreign key) that is checked by triggers (`check_purchase_bill_term`, `check_purchase_bill_allocation`, cleanup on delete). That is covered by the 21 DB tests, but the same pattern will be needed for Sales; keep every new document type in that trigger set. Also: bill totals are not DB-checked against their lines, so a future service bug could store inconsistent totals (see ERP-020).
- **Resolved in part by ERP-016 (session 12, migration 0007, committed as `624a73c` and pushed in session 13):** unbalanced vouchers are now refused by deferred constraint triggers on `JournalVoucherLine` and `CashBankVoucherLine` (SQLSTATE 23514, which the API answers as 409). What remains open is the audit trail (ERP-024) and the lock date (ERP-025). Original note: **Risk (confirmed in the catalog, session 7 — raised ERP-016 priority):** real code now writes posted vouchers, yet the database had no balance constraint and no immutability guard on `JournalVoucher` / `JournalVoucherLine` (no CHECK or UNIQUE on either beyond keys; only `namo_company_consistency` triggers). A future code path, a manual SQL fix or a bug could store an unbalanced or edited posted voucher without the database objecting. Not reproduced as an exploit; absence of the constraint was read from `pg_trigger` / `pg_constraint`. **Session 10:** decision S9 narrows this risk. An unbalanced voucher was a risk (ERP-016: Dr = Cr), but "posted vouchers must be immutable" is no longer the goal; editing in an open period is intended, and the protection becomes the audit log (ERP-024) plus the lock date (ERP-025).
- **Accounting policy (confirmed by owner, November 2026):** use periodic inventory accounting. Purchase bills continue to post Dr Purchase A/c / Cr Supplier; no perpetual Dr Inventory entry is added. Product-wise landed unit values are valuation snapshots for inventory/period-end use. Customs assessments create no supplier payable or GL voucher. Linked service bills remain normal supplier documents; eligible tax-exclusive costs may enter CIF while their input tax follows the bill's existing tax treatment. `LANDED_ONLY` sources affect final landed value but not pre-customs CIF.
- **Unverified (session 6/7):** migrations 0003-0006 on (a) the owner's existing dev DB (owner must run `pnpm db:migrate`), (b) a legacy `db:push` DB, (c) a DB containing rows that violate the new rules. Only the fresh-DB path was run.

## Audit 2026-11-08 (patch, not yet committed)

- Master / Party / Product `PUT` and `DELETE` now answer 404 when `?companyId=` names a different company than the record's (the UI sends it now). Without `?companyId` nothing is checked (older callers). **A consistency guard only; real access control still needs ERP-002.** Non-numeric or out-of-range ids answer 404 instead of 500.
- ERP-017 fixed: `express.json` limit is 5 MB; malformed JSON answers 400, an oversize body 413. The `it.fails` stock-opening test became a plain test.
- CORS is off unless `CORS_ORIGIN` (comma list) is set; the app is same-origin in production and proxied by Vite in development.
- `/api/health` no longer returns the raw database error (logged on the server instead).
- drizzle-orm 0.44.7 -> 0.45.4 (SQL-identifier advisory); `body-parser` pinned to ^1.20.9 by a pnpm override (DoS advisory).
- **Open:** `zod` 3.x advisory (memory use on oversized arrays; fix needs zod >= 4.6.6, a major upgrade, not done); CI pins `pnpm` version 12, confirm it runs green.
- Verified on this patch: typecheck, build, no migration drift, 628/628 tests on PostgreSQL 16 (11 new in `tests/api.hardening.test.ts`, shown to fail without the server fixes).

---

## C. Module inventory

| Module | Status | Evidence / files | Known defects | Remaining |
|---|---|---|---|---|
| Master engine (generic CRUD, dup check, delete guard; DB errors answered as 409, ERP-018) | COMPLETE for current scope (generic CRUD covered by `tests/api.masters.test.ts`; custom rules per master: see the per-master rows and ERP-019) | `server/routes/masterFactory.ts`, `shared/masters.ts`, `server/masters.ts`; exercised via term masters | none found | automated tests |
| Account Group / Sub Group / GL / Sub Ledger masters | PARTIAL: Sub Ledger TESTED (11 tests); Account Group / Sub Group / GL only by the generic tests | `server/db/schema/accounting.ts`, `shared/masters.ts`, `tests/api.subLedger.test.ts` | none found (company triggers exist since ERP-003/015) | tests for GL custom rules (ERP-019) |
| Party (Customer/Vendor) | TESTED (API, 14 tests) | `server/routes/party.ts` (transactional GL+Party+detail), `tests/api.party.test.ts` | — | UI check |
| Product (5 types) | TESTED (API, 31 tests, session 5) | `server/routes/product.ts`, `tests/api.product.test.ts` (per-type rules, links must be same company, uniqueness, type locked, all-or-nothing update, delete guards) | none found | UI check |
| Company / Branch / Fiscal Year / User / User Access | TESTED (API, 40 tests, session 5); roles still not enforced | `tests/api.company.test.ts` (26), `tests/api.userAccess.test.ts` (14) | Roles recorded, not enforced; FY close workflow missing | auth, FY close |
| Area / Sub Area / Agent / Units / Stock Category / Location / Product Groups | NEEDS TESTING (generic tests only) | masters + seed | — | tests (ERP-019) |
| **Purchase Term / Sales Term** | **COMPLETE (masters only)** | `shared/masters.ts` `termMaster()`, `server/masters.ts` CFG, `server/db/schema/billing.ts`; 16/16 API checks (section G) | Term-default assignment (party/product) has no UI; purchase order/bill forms now consume document terms; no Sales-document term consumer yet | calc engine (ERP-009) |
| Opening Balance (API) | COMPLETE for current scope; UI NEEDS TESTING | `server/routes/openingBalance.ts`; 17 API tests (validation, exact totals, Dr=Cr before lock, edit blocked when locked/closed, restore) | `userId` trusted from client; possible lock/save race (ERP-012) | UI check; ERP-012 |
| Stock Opening + Reconciliation | TESTED (API, 44 tests, session 5); UI NEEDS TESTING | `server/routes/stockOpening.ts`, `stockRecon.ts`, `tests/api.stockOpening.test.ts` (value = Qty × Rate, decimals per unit, batch/expiry, uniqueness, all-or-nothing, lock/closed, per-branch reconciliation) | 5000-row cap unreachable, large saves answer 500 (ERP-017) | UI check; ERP-017 |
| Purchase Order / Challan / Bill, linked import-cost sources and Import Cost Assessment | **PARTIAL: purchase schema/service/API/UI and import costing implemented; manual UI check outstanding** | `server/db/schema/purchase{Order,Challan,Bill}.ts`, `server/db/schema/importAssessment.ts`, `drizzle/0003-0016`, `server/services/purchase/*`, `server/routes/purchase.ts`, `src/screens/purchase/*`, `shared/import-costing.ts`, `tests/api.importAssessment.test.ts` | Separate goods and supplier-service invoices; CIF includes eligible tax-exclusive sources; customs/excise assessed separately; value/quantity allocation; periodic Dr Purchase / Cr Supplier; assessment valuation snapshots create no GL voucher. Gaps: auth, posted-bill editing (ERP-026), period-end stock adjustment, mutation/concurrency harness (ERP-022) | Manual UI, owner DB migration, Actions; ERP-002/005/007/022/026 |
| Journal / Cash-Bank Vouchers | PARTIAL: journal voucher and cash/bank voucher screens, services, routes, and API test files included (journal draft/post/reverse, numbering, posted-edit reasons; cash/bank draft/post/reverse and sub-ledger support; migrations 0025-0026). Tests were not run for this update; the purchase-bill voucher writer remains separate. **Dr = Cr is DB-enforced at commit (ERP-016, migration 0007, 22 tests)** | `server/db/schema/vouchers.ts`, `drizzle/0007_voucher_balance.sql`, `drizzle/0025_journal_voucher_screen.sql`, `drizzle/0026_cash_bank_voucher_screen.sql`, `server/services/journalVoucher.ts`, `server/services/cashBankVoucher.ts`, `server/routes/journalVoucher.ts`, `server/routes/cashBankVoucher.ts` | No lock-date guard, no audit writer (ERP-024, ERP-025) | ERP-005 (generalise the writer), ERP-006, ERP-024, ERP-025 |
| Sales documents | PARTIAL: direct Sales Invoice MVP in current uncommitted patch | `server/db/schema/salesInvoice.ts`, migrations 0028–0029, `server/services/salesInvoice*.ts`, `server/services/voucherWriter.ts`, `server/routes/sales.ts`, `src/screens/sales/SalesInvoiceWorkspace.tsx` | Fresh-DB migration and DB tests not run; manual UI not checked; periodic inventory means no stock/COGS posting; no returns, delivery or tax workflow; authentication missing | ERP-009 follow-ups; ERP-002 |
| Reports | MISSING | — | — | ERP-008 |
| Auth / permissions | MISSING (deferred by owner) | — | see risks | ERP-002 |
| Tests / CI | Session 20: `pnpm typecheck`, `pnpm build`, and `pnpm exec drizzle-kit check` passed; `pnpm test` had 275 passing tests and 579 DB-backed tests skipped (no local PostgreSQL test DB) | `tests/`, `vitest.config.ts`, `.github/workflows/ci.yml`, `scripts/test-db.mjs` | Sales DB tests, full fresh-DB migration, manual UI, owner dev-DB migration, GitHub Actions, and broad mutation/concurrency checks remain unverified | Owner: run `pnpm test:db` with local Postgres, verify Actions and apply migrations; ERP-017/019/022 |
| Migrations + DB integrity (account hierarchy + tenant tables + purchase + audit + import assessment + Sales Invoice) | Fresh PostgreSQL 16 path previously verified through 0016; migrations 0028–0029 are generated/hand-authored in this patch but have not been applied to a DB | `drizzle/0000-0029`, migration runner; integrity, purchase, assessment, voucher-balance, audit trail/reason and period-lock tests | Sales Invoice migration/trigger behavior and owner dev-DB upgrade unverified | ERP-005 / owner verification |

---

## D. Prioritized backlog

| ID | Title | Pri | Status | Business objective | Dependencies | Acceptance criteria | Verification |
|---|---|---|---|---|---|---|---|
| ERP-001 | Restore corrupted `shared/masters.ts`; add Purchase/Sales Term definitions | P0 | **Done (pushed in `dc3a184`)** | App compiles and runs again | — | `tsc` clean, build clean, server starts, term CRUD+rules work | Section G |
| ERP-004 | Test + CI baseline | P1 | **Done (pushed `0fd03ab`; first CI run green)** | Prevent a repeat of ERP-001; safety net for accounting work | — | Vitest; unit tests for decimal + master definitions; API integration tests (master registry/CRUD, term rules, opening balance); GitHub Actions runs build + tests on Postgres | 154 tests pass; mutation checks; fresh-copy CI replay (section G). First GitHub Actions run (`39455007886`) green |
| ERP-002 | Authentication, authorization, tenant isolation | P0 | **Deferred by owner (2026-10-20)** | Stop cross-company access and user spoofing before any real data | Decision: auth approach (see F) | Login; server derives user + allowed companies from session; every route checks company membership and role; `userId` never read from body; tests for cross-tenant denial | Authz tests |
| ERP-003 | Commit real migrations; move invariants into DB | P1 | **Done (committed `7547005`)** | Reviewable, repeatable schema changes | — | `drizzle/` un-ignored; baseline migration; GL company triggers (+ parent-ledger rule, group/sub-group move guards, pre-flight on dirty data); fresh-DB and legacy-DB upgrade paths; FK name fixed; CI drift check | See section G (fresh DB, legacy `db:push` DB, dirty DB, idempotence, drift, 162 tests) |
| ERP-005 | Journal Voucher posting service: **generalise** the purchase service's private `writeVoucher` / balance check / reversal into one shared service (do not build a second poster) | P1 | In progress (purchase and Sales Invoice now use extracted shared writer; general journal service, API and workspace remain separate) | Shared posting foundation for sales and non-purchase transaction workflows | ERP-014, ERP-016, ERP-024, ERP-025 (ERP-015 done; ERP-002 deferred: service takes an explicit `actorUserId` so real auth plugs in later; until then it is dev-only) | Atomic post; Σdebit = Σcredit enforced in service **and** DB; fiscal-year open + not closed; date after the company lock date (ERP-025); GL active/company-scoped; numbering; edit and delete of a posted voucher allowed in an open period and audit-logged (S9, ERP-024); reversal stays available as a correction route; audit fields | Concrete Dr/Cr example tests |
| ERP-006 | Cash/Bank Voucher | P1 | Backlog | Receipts/payments | ERP-005 | Same controls as ERP-005 | Tests |
| ERP-007 | Fiscal-year close + period lock | P2 | Backlog | Audit freeze | ERP-005, ERP-025 | Close blocks posting; carry-forward creates openings (schema has roll-forward trace column); the year close and the company lock date (S9, ERP-025) agree on what is frozen | Tests |
| ERP-008 | Reports: Ledger, Trial Balance, P&L, Balance Sheet | P2 | Backlog | Financial visibility | ERP-005 | TB balances; BS equation holds; ties to control accounts | Tests |
| ERP-009 | Sales documents; reuse the purchase terms calc engine (`server/services/purchase/terms.ts`, `docTerms.ts`) | P2 | **PARTIAL: direct Sales Invoice MVP in current uncommitted patch** | Core trade workflow | ERP-005, ERP-008 | Sales Invoice uses the shared pricing engine, posts balanced journals and reverses posted invoices; fresh-DB/service tests and manual UI verification remain. Follow-ups: stock movements/COGS, returns, tax and receivables settlement | DB/service tests + UI |
| ERP-010 | Hygiene: single lockfile, README/package manager, FK name length | P3 | **Done** (lockfile + README in `0fd03ab`; FK rename in `7547005`) | Maintainability | — | Lockfile + README done; FK now has an explicit short name (ERP-003) | Clean install |
| ERP-011 | Align `toCents` (truncates) with `mulRound2` (rounds) | P3 | Backlog | Avoid 1-paisa drift if both are ever mixed | — | One documented rounding rule; test updated (currently characterizes truncation) | `tests/decimal.test.ts` |
| ERP-012 | Close lock/save race in opening balance | P2 | Backlog | Locked balances must not change | ERP-004 | Check lock/closed state and write inside one transaction with a row lock; concurrent test | Concurrency test |
| ERP-016 | Per-voucher balance (Dr = Cr) enforced in the database at commit (narrowed by decision S9; the earlier "posted vouchers immutable" half was dropped) | P1 | **Done and pushed in `624a73c` (session 13)** | Books cannot be unbalanced, even by a buggy code path or a manual edit | ERP-005 design | Deferred (commit-time) constraint trigger on the line tables of both voucher types: sum of debits = sum of credits per voucher, so an edit that deletes and re-inserts lines inside one transaction is allowed; readable message with `ERRCODE = 'check_violation'` (ERP-018 turns it into 409); tests with concrete Dr/Cr examples, including edits that rewrite the lines | Session 12: 22 new tests red-first and 7 mutation checks caught; session 13: 466/466 twice, build and drift check passed |
| ERP-013 | Master list latency | P3 | Backlog (low) | Snappy screens | — | Only if slowness appears in real use on the owner's machine (his run: 22 lists in ~1.3 s) | Timing |
| ERP-015 | DB-level company consistency for all tenant-scoped links (OpeningBalance, StockOpening, SubLedger, Party, Voucher tables…) | P1 | **Done (committed `7547005`)** | A bug or new code path must not be able to mix companies' books | ERP-003 | Registry-driven generic trigger (`namo.company_source`/`company_link`) covering every tenant-scoped table; completeness test fails CI if a new FK is unregistered; audit function; migration with dirty-data pre-flight | 15 tests red-then-green; mutation checks; legacy + dirty upgrade paths (section G) |
| ERP-014 | Extend tests: party, product, stock opening + reconciliation, sub-ledger, user access, company/branch/fiscal-year masters | P1 | **Done (party `a2e6a31`; the other five files `60a1cd0`, merged to `main` in `dbf5b4b`)** | Cover the remaining existing workflows before building on them | ERP-004 | Each route has success + failure + invariant tests | 317/317 in session 5; **re-verified in session 6 on the merged `main`: 338/338 twice** (317 + 21 purchase-bill DB tests). Mutation checks on every file (session 5). Remaining owner item: check the GitHub Actions run |
| ERP-018 | Map database errors correctly: read the Postgres error from `err.cause`; never return SQL text to clients | P1 | **Done (committed `1079c7d`); CI status unread: owner to check** | The DB safety net must answer 409, and clients must never see SQL | — | `pgError()` finds the PostgresError through `.cause`; 23505 / 23503 / 23514 -> 409 with safe messages; unknown errors -> generic 500, details only in the log; the `it.fails` test became a plain `it`; real-error tests for each code | 421/421 twice; 10 new tests red first (9 failed for the right reasons), then green; 5 mutation checks caught (section G) |
| ERP-017 | Stock opening: a save of more than ~1,300 rows answers 500; the 5000-row rule is unreachable | P2 | **Backlog (reproduced)** | Large catalogues must save, or be refused with a clear message | ERP-018 (same error handler) | Raise the JSON body limit for that route (or save in pages); also answer malformed JSON 400 (the generic handler now answers any body-parser error as 500 "Server error"); `entity.too.large` answered 413 with a message; the 5000-row rule reachable and tested; the `it.fails` test in `tests/api.stockOpening.test.ts` becomes a plain `it` | Same signal |
| ERP-019 | Tests for the remaining custom master rules: General Ledger (parent hierarchy and cycles, party-linked ledgers, "Requires Sub Ledger" toggle), Location hierarchy, Account Group / Sub Group, and the simple masters (Area, Sub Area, Agent, Unit, Stock Category, Product Group) | P2 | Backlog | Finish covering every existing master before building on them | ERP-004 | Success + failure + invariant tests per master | CI green |

| ERP-020 | Purchase workflow and inventory costing (order, challan, bill, cost sources and import assessments) | P2 | **PARTIAL: purchase flows plus import source/assessment work are built; periodic policy confirmed; auth, manual UI and stock/period-end valuation remain** | Make the existing purchase workflow usable and its costing auditable | ERP-018, ERP-016, ERP-002 (or an explicit dev-only actor) | Routes call `server/services/purchase` only; server validation and company scoping; keyboard-entry screens; separate goods/service supplier invoices; CIF from eligible tax-exclusive source costs; customs/excise assessment separated from real invoices; value/quantity allocation; periodic Dr Purchase / Cr Supplier; product valuation snapshots, no extra assessment voucher | DB-backed tests pass; manual UI and period-end stock adjustment/reporting remain |
| ERP-022 | Harden the purchase layer: mutation-check service/API rules; add concurrency tests for bill posting, numbering, challan quantity, and import assessment versus posting/reversing linked source/additional bills | P2 | Backlog | Prove the service and routes hold under real use | — | Each business rule broken on purpose makes a test fail; concurrent tests pass; any race found is fixed | Mutation + concurrency runs |
| ERP-023 | Error-handling follow-ups from ERP-018: make `translate()` in `server/services/purchase/common.ts` use `pgError()` (it has its own copy of the `.cause` logic); decide answers for other client-fixable SQLSTATEs now generic 500 (23502 not-null, 22001 too long, 22003 out of range, 22P02 bad text); `/api/health` still returns the raw error message | P3 | Backlog | One consistent, safe error contract | ERP-018 committed (**satisfied: `1079c7d`**) | Single helper; chosen codes mapped to 400/409 with tests; health returns no internals | Tests |
| ERP-021 | Housekeeping: delete merged branch `claude/purchase-bill-schema`; decide whether tracker/PR descriptions should record the purchase-bill design rules (currently only in schema comments and migration SQL) | P3 | Backlog | Tidy repo | — | Branch removed by the owner; design rules mirrored in section F | — |
| ERP-024 | Audit trail for financial documents: who, when, old and new values, written by the database | P1 | **DONE except follow-ups: parts 1/2 and hardening pushed; migration 0015 adds the four import-assessment tables to audit/reason coverage** | In an open period posted documents may be edited, so every change must be traceable (S9) | ERP-002 for authenticated actor identity | Existing voucher, bill, term and allocation audit rules remain; migration 0015 also audits assessment headers, terms, allocations and immutable line snapshots and applies posted-row reason guards. **Open:** runtime-role separation; a log screen; ERP-026 must pass reasons when editing bills; decide whether orders, challans and stock openings are audited | Audit/API tests; latest full suite 591/591; existing mutation checks not repeated |
| ERP-025 | Company lock (closing) date and its override | P1 | **DONE on main (`64b75b7`, migration 0011); migration 0015 extends lock-date coverage to assessment documents** | Freeze old periods without closing the whole year, like the QuickBooks closing date (S9) | ERP-024, ERP-016 | One lock date per company; covered dated documents are guarded by `Audit_lock`; override uses lock password + reason one request at a time, audit-logged; password stored as scrypt hash. **Open:** admin permission (ERP-002); password-attempt limit; lock-date screen; generic vouchers need `guardPeriod` (ERP-005); FiscalYear close relationship (ERP-007); a privileged SQL role can set the transaction override | `tests/db.periodLock.test.ts` (24), `tests/api.periodLock.test.ts` (22); session 18 verification; 0015 tests pass in session 19 |
| ERP-026 | Purchase service: allow editing and deleting a posted bill in an open period | P2 | Backlog | Match S9; today a posted bill is refused edits ("A posted bill cannot be edited. Reverse it and enter a correct one.", `purchaseBill.ts`) and corrected only by reversal | ERP-024, ERP-025, ERP-016 | Editing a posted bill re-prices, re-checks quantities against challan/order and rewrites its voucher in one transaction; refused on or before lock date; reversal still works; additional-bill/reverse-once rules are reviewed; cost-basis edits must reverse and rebuild any active import assessment; tests are rewritten rather than deleted; confirmed challans and approved orders keep today's rules | Service tests; mutation checks |
| ERP-027 | IRD edition: a separate, later version of the app | P3 | Not started (owner decision 2026-10-22: made later, separately) | Meet IRD requirements when the time comes | Requirements written from IRD's own documents first | Not specified and not assumed. This item exists so nothing in the SME edition is taken to be IRD-compliant. Expectation, unverified: stricter rules on editing posted documents. Recommendation, not decided: keep the editing and locking rules in one module so the second edition can replace them | — |

---

## E. Current task and next action

- **Current task (session 21):** Sales Invoice MVP and the account side panel are pushed to `main` and verified on a fresh PostgreSQL 16 (878/878 tests). Next: manual UI check of draft → post → reverse, then choose between bill-wise adjustment (unpaid bills and credit limit in the side panel) or a Ledger report with Save & New; sales returns/tax/stock-COGS scope still open.
- **What session 12/13 established (run, not read):** against a local PostgreSQL 16 test DB, baseline `2869c1b` passed 444/444; after ERP-016 the full suite passed 466/466 twice across 20 files. Session 13 independently repeated both full-suite runs, `pnpm build`, and the Drizzle migration-generation check (no schema changes). Only the ERP-017 `it.fails` tests remain.
- **Files changed for ERP-016:** `drizzle/0007_voucher_balance.sql` (new), `drizzle/meta/0007_snapshot.json` (new, generated), `drizzle/meta/_journal.json`, `tests/db.voucherBalance.test.ts` (new), `PROJECT_TRACKER.md`. Session 13 changed only the tracker after applying commit `624a73c`.
- **Owner actions still open:** (1) run `pnpm test:db` locally too (passed in session 21 on a cloud test DB); (2) apply pending migrations through 0029 to the owner dev DB with `pnpm db:migrate` (do not recreate it); (3) check GitHub Actions for `10e90a5`; (4) manually verify the new Sales Invoice screen and previously added Purchase screens; (5) confirm or change choices 2-4 in S9; (6) plan DB-role separation before relying on audit triggers against privileged SQL access. The inventory method is decided: periodic.
- **Blocker:** no build/test blocker. Audit identity remains caller-supplied (ERP-002), owner dev-DB upgrade, browser/UI verification and GitHub Actions remain unconfirmed, and explicit mutation/concurrency runs remain open under ERP-022. A privileged database role can bypass triggers; landed-cost-only line updates remain an intentional reason-guard exception.
- **Single best next action:** manually exercise Sales Invoice draft → post → reverse and the account side panel in the browser, apply migrations through 0029 to the dev DB, then continue with bill-wise adjustment or the Ledger report; ERP-022 purchase mutation/concurrency tests and ERP-026 posted-bill editing also remain.

---

## F. Decisions and assumptions

**Confirmed (from code):**
- One shared master definition drives UI and server validation (`shared/masters.ts`); `tests/masters.definitions.test.ts` guards it.
- Term semantics follow `server/db/schema/billing.ts`. Money is `numeric`; arithmetic via BigInt in `shared/decimal.ts`.
- Server-joined display columns follow the `<lookup>Id` -> `<lookup>Name` convention.
- `SubLedger` may belong to a ledger and/or a party (schema comment); the master screen always sets the ledger.

**Decisions made:**
- (S1) Restore `shared/masters.ts` from history; one factory for both term masters.
- (S2) **Owner: skip login for now**; ERP-002 deferred (risk open). **pnpm** is the package manager. Integration tests only run against a local DB whose name contains "test"; in CI an unsafe/missing DB fails the run; `scripts/test-db.mjs` pins `DATABASE_URL_DIRECT`. `allowBuilds: esbuild: true`.
- (S3) Schema changes go through committed migrations (`pnpm db:generate` -> review -> commit); `db:push` is for throw-away experiments only; CI fails on schema/migration drift. Existing `db:push` databases use one-time `pnpm db:baseline`. Check violations (23514) were meant to surface as HTTP 409 — found not true in session 5; **made true by ERP-018 (session 8, committed `1079c7d`)**.
- (S4) **Company consistency is registry-driven.** One generic trigger instead of ~70 hand-written ones; every tenant-scoped table is registered; a **completeness test reads the catalog and fails CI if a new FK between tenant tables is not registered** (or a new table is neither registered nor listed as global: only `User` and `AuditLog`). Consequence: adding a table/FK means adding a registry row in a new migration.
- (S4) **A record's company can never change** (direct `companyId`; for child tables, the owner's company). **Behavior change vs ERP-003:** an *empty* Sub Group/Account Group can no longer be moved to another company; the ERP-003 control test that allowed it was rewritten to assert the refusal. Rationale: moving records between companies is a copy, never an UPDATE.
- (S4) A registered row whose company cannot be determined (e.g. a SubLedger with neither ledger nor party) is **rejected**; the migration pre-flight reports existing such rows.
- (S4) Implementation notes: trigger fires only when a company-relevant column is written (`UPDATE OF ...`); named `namo_company_consistency` so the more specific ERP-003 triggers (uppercase names) run first and their messages win; no row locks (company is immutable, so a parent's company cannot change underneath a check); functions are VOLATILE so they see rows written earlier in the same transaction. Cost: a few indexed lookups per write to registered tables.
- (S5) A test that documents a **reproduced defect** uses `it.fails` with a comment naming the ERP id: CI stays green, and the test starts failing once the defect is fixed, which is the signal to turn it into a plain `it`. Two exist: ERP-017 (`tests/api.stockOpening.test.ts`), ERP-018 (`tests/api.company.test.ts`). Tests remove the data they create; users cannot be deleted through the API, so `tests/api.userAccess.test.ts` removes its own users directly in the database. The company/branch/fiscal-year tests build everything inside a throw-away **inactive** company so it never shows in the header switcher and the seeded companies are only read.

- (S6) **Purchase Bill design, as merged by the owner in PR #2 (taken from the schema comments and migrations; I did not independently confirm these business rules with the owner):** (a) invoice number unique per branch + fiscal year (vouchers stay unique per branch); (b) `invoiceType` (LOCAL / IMPORT) and `purchaseType` (goods/service x capital/other) are separate; the legacy \"Taxable Capital\" option was retired; (c) billing terms are not columns on the bill: they live in `PurchaseDocumentTerm` with `documentType = PURCHASE_BILL`; (d) an ADDITIONAL purchase is a second bill pointing at a main bill (one level only) and may allocate ADDITIONAL-category terms to the main bill's lines (landed cost); (e) vendor is a ledger (e.g. CASH A/C), not necessarily a Party; (f) credit limit, balances, stock qty and total qty are computed on read, not stored; (g) serial numbers are not modelled. Consequence: all totals and posting are service-layer duties (ERP-020). Nepal-specific VAT purchase-book rules are referenced by `purchaseType` but not verified against statute.

- (S7) **Purchase service design, as pushed in `69b5559` (read from the code; not confirmed with the owner):** services live in `server/services/purchase/` and are called with an explicit `actor.userId` and run inside one transaction (`inTx`); numbering is per branch + fiscal year under `pg_advisory_xact_lock`; a bill's quantity is capped by its challan / order (with optional tolerance); a posted bill is immutable and is undone only by a **reversal bill** (new posted bill + voucher with Dr/Cr swapped, only once, not itself reversible, blocked while live additional bills exist); posting writes one voucher: Dr purchase/asset ledger per line and additive terms, Cr deductive terms, Cr vendor; **landed cost is for valuation only and is never double-booked**; posting refuses missing ledgers, zero totals, missing batch/expiry on tracked products, and IMPORT bills without a customs declaration number. Consequence: ERP-005 should reuse this voucher writer; ERP-016 must keep these flows valid. **Partly superseded by S9:** "a posted bill is immutable" describes the current code, not the target (ERP-026); the reversal flow stays as a correction route.

- (S8) **Error contract (ERP-018):** the API answers from the Postgres error code, never from drizzle's wrapper text. 23505 -> 409 "Duplicate value..."; 23503 -> 409 ("Cannot delete: this record is used elsewhere." on DELETE, "A linked record does not exist or can no longer be used." otherwise, chosen by HTTP method so it does not depend on the database's message language); 23514 -> 409 with the database rule's own message (trigger messages are written for people, so ERP-016's voucher rules should raise readable messages with `ERRCODE = 'check_violation'`); everything else -> 500 `{message: "Server error"}` with the detail in the server log only. A `PostgresError` is recognised by `name === "PostgresError"` (postgres.js); if the driver ever changes that, errors fall back to the safe generic 500, never to leaking.

- (S9) **Immutability policy: QuickBooks / Xero style (owner decision, 2026-10-22, for the SME edition).** (a) While a period is open, posted documents (vouchers, purchase bills, their lines) can be edited and deleted; nothing becomes immutable at the moment of posting. (b) Every change is kept in an audit log: who, when, old and new values (ERP-024). (c) A company has a **closing (lock) date**; a document dated on or before it cannot be created, edited or deleted (ERP-025). (d) After the lock date, an edit needs the **lock password or admin permission** (the owner said either one; ERP-025). (e) A separate **IRD edition** will be made later as its own version (ERP-027); the SME edition is **not** claimed to meet IRD rules, and no IRD rule is assumed here. **Read from the code in session 10:** the `AuditLog` table exists but nothing writes to it (no trigger in migrations 0000-0006, no code reference); there is no company lock date (only the year-level `FiscalYear.isClosed` and `isOpeningBalanceLocked`); the purchase service refuses to edit a posted bill (`purchaseBill.ts`) and a confirmed challan (`purchaseChallan.ts`); the reversal flow works. **Consequences:** Dr = Cr must still be enforced by the database (ERP-016), because an edit must never leave an unbalanced voucher; reversal stays as a correction route but is no longer the only one (ERP-026); until ERP-002 exists there is no admin role to check, so only the password override can be built first; the `AuditLog` table has no `companyId` (it is global, S4), so per-company audit views need a design choice (ERP-024). **Owner's answers (2026-10-22):** (1) a reason is **required** when editing or deleting a posted document. For (2) to (4) the owner said "the best option" and left the choice to me, so these are **my choices, open to change**: (2) the override allows **one edit at a time** (QuickBooks asks again each time); it needs a reason and is audit-logged; there is no standing unlock window. (3) The lock date covers **vouchers and their lines and purchase bills and their lines** (terms and allocations included). Orders and challans are not accounting entries and are not covered. Opening balances and stock openings keep their own lock (`isOpeningBalanceLocked`, closed year) and are not tied to the lock date. (4) **Confirmed challans and approved orders keep today's rules** (a confirmed challan is not edited); revisit when the inventory method (section B) and a stock ledger are decided. **Recommendation (mine, not decided):** keep the editing and locking rules in one module so the IRD edition can replace them without touching the rest.

- (S10) **Voucher balance rule (ERP-016, session 12; my design, not confirmed with the owner beyond S9):** `namo.check_voucher_balance()` runs from two `CONSTRAINT TRIGGER ... DEFERRABLE INITIALLY DEFERRED ... FOR EACH ROW` triggers (`JournalVoucherLine_balance`, `CashBankVoucherLine_balance`) on INSERT, DELETE and UPDATE OF voucher id / debit / credit. At commit it sums the voucher's lines and compares exactly (`numeric`, no tolerance); a line moved between vouchers checks both. A voucher with no lines (a draft) or all-zero lines is balanced and allowed. The message names the voucher and both totals and uses `ERRCODE = 'check_violation'`, so the API answers 409 (S8). Cost: one small indexed sum per changed line at commit. Not covered: negative amounts, a line with both debit and credit, TRUNCATE. Migration 0007 refuses to install if existing vouchers are unbalanced and lists their ids. Tests that need the check inside a transaction use `SET CONSTRAINTS ALL IMMEDIATE` followed by `SET CONSTRAINTS ALL DEFERRED` (immediate stays on for the rest of the transaction otherwise).

- (S11) **Audit trail design (ERP-024 part 1, session 14; my design, not confirmed with the owner beyond S9):** (a) `namo.audit_row()` is one AFTER row trigger named `Audit_trail` on 10 tables: `JournalVoucher`, `JournalVoucherLine`, `CashBankVoucher`, `CashBankVoucherLine`, `OpeningBalance`, `PurchaseBill`, `PurchaseBillLine`, `PurchaseBillImportDetail`, `PurchaseDocumentTerm`, `PurchaseDocumentTermAllocation` (the last two also hold purchase-order terms). Not audited: orders, challans, stock openings, masters. (b) `AuditLog` gets a required `companyId`, **not** a foreign key (history outlives a company, and the log can never be edited) worked out by the trigger with `namo.company_of`; a child row removed by ON DELETE CASCADE takes the company from its parent's earlier log entry. (c) Who and why come from two per-transaction settings, `namo.actor_user_id` and `namo.change_reason`, set by `setAuditContext` (`server/db/audit.ts`); every purchase write service now goes through `inActorTx`, and the opening-balance save sets it too. A call without a user clears the previous one. A setting that is not digits is refused. (d) `changedBy` is now ON DELETE RESTRICT: a user who appears in the log cannot be deleted (deactivate instead). (e) `AuditLog` refuses UPDATE, DELETE and TRUNCATE (23514, so the API answers 409); a database superuser can still drop the triggers. (f) An UPDATE that changes nothing writes nothing. (g) A bill is written in several steps, so one service call can leave several log rows for one bill. (h) History starts at migration 0008; migration refuses to run if `AuditLog` already holds rows. (i) Migration 0009 now requires a reason for changes/deletes of posted rows and child INSERTs into posted documents; initial posting/reversal uses an explicit table-and-parent GUC scope set and restored by service code. Nothing edits a posted document yet; ERP-026 must pass a reason through `setAuditContext`. (j) Cost: one extra insert per audited row write, plus `to_jsonb` of the row. **Part 2 (sessions 16-17; migrations 0009 and 0010, hardening `351989c`):** (k) a BEFORE INSERT OR UPDATE OR DELETE trigger `Audit_reason` (`namo.require_change_reason`) on the 9 posted-document tables (all audited tables except `OpeningBalance`) refuses a change to a row of a POSTED document unless `namo.change_reason` is non-blank (SQLSTATE 23514, API 409). A child is posted when its parent is (terms and allocations only for `PURCHASE_BILL` documents). Exempt: drafts, the posting transition itself, child INSERTs only inside the explicit service table/parent scope, an UPDATE that changes nothing, an UPDATE of a `PurchaseBillLine` touching only `allocatedTermAmount`, `landedAmount`, `landedRate` (a deliberate broad policy exception available to any SQL caller), and rows deleted by cascade (the parent's own DELETE is the gated step). (l) The reason is the owner's answer 1 in S9. Nothing in the application edits a posted document yet, so today the rule only stops other code paths, manual SQL and mistakes; ERP-026 must set the reason through `setAuditContext`. (m) `GET /api/audit` (`server/routes/audit.ts`): `companyId` required, only the audited tables accepted (`AUDITED_TABLES` in `server/db/audit.ts`, kept equal to the database by a test), ids returned as text because they are bigint, `changedFields` for UPDATE rows (ignores `updatedAt`), `limit` 1 to 200 (default 50), paging by `before`. It trusts the caller's `companyId` like every other route until ERP-002. (n) Review hardening: a BEFORE INSERT trigger on `AuditLog` refuses any insert not made from inside another trigger (`pg_trigger_depth() < 2`), so a plain INSERT cannot forge an entry; it does not stop a role that can create triggers or functions, or a superuser. (o) `inActorTx` reads the caller's `namo.actor_user_id` and `namo.change_reason` before a nested call and puts them back afterwards, because a stale reason would also satisfy rule (k) for a posted document; after an error nothing is restored because the savepoint rolls its settings back. (p) The opening-balance PUT and lock routes accept only an existing, active `userId` (400 otherwise), like the purchase routes. (q) `session_replication_role = replica` and superusers bypass all of these triggers; the purchase API test cleanup relies on that on purpose. (r) The custom GUC scopes are application conventions, not a security boundary against the DB role; role separation remains deployment work.

- (S12) **Company lock date design (ERP-025, session 18; my design, not confirmed with the owner beyond S9):** (a) `CompanyLock` (own table with a surrogate id, one row per company, registered in `namo.company_source`) holds `lockDate` and `passwordHash`; it is not a column of `Company` so the generic master engine never carries the hash. A CHECK requires a password whenever a date is set. (b) Trigger `Audit_lock` (BEFORE, sorts ahead of `Audit_reason`) on the same 9 tables as migration 0009 refuses INSERT / UPDATE / DELETE of a row whose document date (`namo.document_date`: voucherDate / invoiceDate, children by their parent) is **on or before** the lock date; an UPDATE checks both the old and the new date, so moving a document into or out of a locked period is refused. Drafts are covered. Orders, challans, opening balances and stock openings are not (S9 answer 3). The landed-cost-only UPDATE of a `PurchaseBillLine` is exempt (same broad carve-out as 0009, available to any SQL caller). (c) **Override = one edit at a time:** the application checks the lock password (scrypt, `server/services/periodLock.ts`) and then sets `namo.lock_override_company = <company id>` for that transaction (`grantLockOverride`); a non-blank `namo.change_reason` is still required. `setAuditContext` clears the override, so it cannot outlive its edit. (d) The log: `AuditLog.lockOverride` is true when the audited change touched a locked period (computed by the same `namo.locked_by` the guard uses). Lock-setting changes are logged by `namo.audit_company_lock` **without the hash** (`passwordSet`, `passwordChanged` instead). (e) Raising or first-setting the date needs nothing; lowering/clearing it, changing the password, or deleting the row needs the current password + reason (`CompanyLock_guard`, and the service). (f) API: `GET/PUT /api/period-lock`; bill routes accept `lockOverride: { password, reason }`; `HttpError` gained an optional `code` (`PERIOD_LOCKED`, `LOCK_PASSWORD_WRONG`, `LOCK_PASSWORD_REQUIRED`, `LOCK_NOT_SET`) returned only when set. The password is checked whenever a lock exists and an override is sent, even for an open-period date; with no lock date an override is ignored. (g) A bill from a locked period is corrected by reversing it with a reversal dated in an open period: no password, because the original is never edited (S7); a reversal dated inside the locked period needs the override. (h) **Limits, stated plainly:** no login (ERP-002) so "admin permission" is not built and the actor is caller-supplied; no attempt limit or delay on the password; a role that can run arbitrary SQL can set the transaction setting itself or drop the triggers (role separation, S11 r). (i) `FiscalYear.isClosed` and the lock date are independent until ERP-007 states how they relate. (j) Voucher posting for non-purchase documents does not exist yet; ERP-005 must call `guardPeriod` (the database refuses regardless).

- **S12 extension (session 19, migration 0015):** the four assessment tables participate in audit, audit-reason and company lock-date coverage. The database locks the import goods bill while applying an assessment or changing linked source/additional bill posting, reversal or source-link/treatment; revise the basis by reversing the assessment first. Applied assessment snapshots also preserve signed line allocations from already-posted additional bills, outside CIF.
- (S13) **Periodic inventory and import-cost policy (owner confirmed, November 2026):** purchase bills keep Dr Purchase A/c / Cr Supplier; **SUPERSEDED by S14 for vouchers:** the assessment is an invoice-free document; it updates product landed-value/rate snapshots for inventory valuation. Linked service invoices remain separate supplier bills; only eligible tax-exclusive value contributes to CIF, and their input tax follows the bill's normal treatment. `LANDED_ONLY` source costs enter final landed value but not pre-customs CIF; assessment and linked costs allocate by value or quantity.

**Assumptions awaiting owner confirmation:**
- Auth approach when ERP-002 resumes; deployment target; Nepal-specific tax/calendar rules (unspecified, not assumed); "Master Account" as an enum on Account Group.
- Owner's dev DB: baseline preserves it; recreating is the alternative.
- That a SubLedger with neither ledger nor party is not a real use case (the migration refuses existing ones rather than guessing).

---

- (S14) **Cost assessment redesign (session 20, owner-confirmed through worked examples):** (a) purchase types: GOODS_PURCHASE_OTHERS inventory, SERVICE_PURCHASE_OTHERS expense, SERVICE_PURCHASE_CAPITAL capital services, GOODS_PURCHASE_CAPITAL fixed assets. (b) Any main goods bill (local or import) can have linked service bills and a cost assessment; linked cost joins landed cost, unlinked stays expense. (c) GENERAL terms stay on bills; ADDITIONAL terms belong to assessments (DB-level enforcement and retiring legacy ADDITIONAL bills deferred). (d) Every purchase term needs its own ledger (now required in the master); each assessment charge also needs an **against ledger** (master `defaultAgainstLedgerId`, overridable; sub-ledger if the ledger requires it). Applying posts Dr own / Cr against (swapped for deductive); reversal posts the mirror voucher (`reversalVoucherId`, number `R-...`). (e) `PurchaseTerm.affectsStockValue` (default true; migration backfills VAT-named ADDITIONAL terms to false - a name heuristic, review): a charge that does not affect stock value posts but stays out of landed cost; overridable per row. (f) **Manual product-wise split:** per charge `allocationMode` AUTO|MANUAL; typed amounts are stored as draft allocation rows, must add up to the charge (apply refused with 409 until the difference is 0); landed value stays derived. (g) DB trigger `check_assessment_apply` refuses an applied assessment with a charged term lacking ledgers or without its voucher. (h) Worked examples are tests: local landed 6,700 and import landed 7,050 (import VAT 786.50 posted, not in stock value). **Owner answers (session 20, after the build):** one service bill never covers several shipments and one declaration never covers several invoices, so the one-goods-bill-per-assessment design stays and no shipment hub or many-to-many link is needed. Foreign currency is optional: migration 0018 adds `currencyCode`, `exchangeRate` (NPR per unit) and `foreignInvoiceAmount` to `PurchaseBillImportDetail` as reference fields (all three or none; amounts on bills stay in NPR). How duty is paid is the user's choice per assessment: the against ledger defaults to the one last used for that term (`lastAgainstLedgerId` in lookups), else the master default. Still open: exchange gain/loss between invoice and customs rate; retiring legacy ADDITIONAL bills.

## G. Verification record

Sandbox: Linux, Node 22, pnpm 12.14.0, throwaway PostgreSQL 16 databases (never the owner's DB). Owner independently ran `pnpm test:db` on Windows for ERP-004: 154/154. GitHub Actions run `39455007886` on `0fd03ab`: success (install, schema+seed, build, tests).

**Session 19 (Import Landed Costing, 2026-11-02–04; feature commit `743d5cf`, pushed to `main`):**
| Check | Result |
|---|---|
| Migration 0018 | Optional foreign currency/rate/amount on import detail with a check constraint. Owner action: `pnpm db:migrate`. |
| Migration 0017 | Cost assessment ledgers, against ledger, affectsStockValue, apply voucher/reversal voucher, generalized guards for local goods bills. **Owner action: `pnpm db:migrate` on the dev DB** (term ledger now required; review the VAT backfill). |
| Migrations 0013–0016 | Applied through the complete chain on disposable PostgreSQL 16. Added linked import service-cost sources, CIF/landed-only treatment, assessment headers/terms/allocations/line snapshots, audit/reason/period-lock coverage and target-basis guards. |
| `npm run test:db` | Latest run passed: **29 files, 601/601** (session 20, after migrations 0017-0018, manual allocation and optional currency). Earlier: 28 files, 591/591. Includes CIF/source allocation, existing posted additional-bill term reconciliation, apply/reverse snapshots, GL neutrality, API restrictions and direct-SQL post/unpost/source-link/treatment/already-posted-insert guards. |
| `npm run build` / `pnpm exec drizzle-kit check` | Both passed; staged diff whitespace check passed before commit. |
| Not run | Owner dev-DB migration through 0016; manual browser/UI verification; GitHub Actions for `743d5cf`; broad mutation and concurrent-run harness (ERP-022); role separation. |

**Session 18 (ERP-025, 2026-10-27/28, fresh clone of `main` = `0510b84`):**
| Check | Result |
|---|---|
| Baseline before any change | `pnpm test:db`: 23 files, 533/533 on disposable PostgreSQL 16 |
| Migration 0011 | applies on the fresh-DB path; the first draft (primary key = `companyId`) broke `namo.company_violations()` (it addresses rows by `id`), so `CompanyLock` got a surrogate `id` and a unique index on `companyId` |
| `pnpm test:db`, run 1 and run 2 (final code) | both exit 0; **25 files, 579/579** (533 + 24 database + 22 API); one existing test changed on purpose (`tests/db.auditTrail.test.ts`: `CompanyLock` joins the audited-table list) |
| `pnpm build` / `drizzle-kit generate` | exit 0 / "No schema changes"; only `0011` files untracked |
| Mutation checks (12, all caught) | M1 `<=` to `<` 1; M2 old date ignored 4; M3 override for any company 1; M4 no reason with override 1; M5 lowering needs no override 1; M6 hash in audit log 2; M7 landed carve-out removed 1; M8 flag never set 3; M9 delete pre-check removed 2; M10 edit ignores old date 1; M11 reversal not checked 2; M12 wrong password accepted 4 |
| Not run | GitHub Actions; owner dev-DB migration 0003-0011; browser/UI (no lock screen exists); concurrency; legacy `db:push` DB; role separation. **Known gap:** "an override cannot outlive its edit" (`setAuditContext` clearing it inside a caller-kept transaction) has no dedicated test; the API tests cover it only per request |

**Session 17 (implementation and verification: 2026-10-25; push/tracker continuation: 2026-10-27):**
| Check | Result |
|---|---|
| Repository state | Applied the session 16 patch as `f6e6714` on `ddc754f`; follow-up hardening committed as `351989c`; pushed both application commits to `escorpyy/namo` `main` on 2026-10-27 together with this tracker update |
| Review fixes | The original transaction-XID exception failed under nested savepoints; replaced it with an exact child-table/parent GUC scope, used for purchase voucher posting and reversal copies, and added INSERT plus inbound-reparenting guards. Audit API now bounds PostgreSQL integer/bigint values and refuses duplicate/empty query parameters. The landed-cost-only exception remains deliberately broad and is documented as a policy carve-out. |
| `pnpm build` | exit 0; TypeScript and Vite production build passed |
| `pnpm exec drizzle-kit generate` | No schema changes, nothing to migrate |
| `pnpm test:db`, run 1 and run 2 | both exit 0 on disposable local PostgreSQL 16; **23 files, 533/533 tests** each time |
| Not run | GitHub Actions; owner dev-DB migration 0003-0010; browser/manual UI; concurrency; mutation checks were not repeated after the session 16 set; role separation; actual posted-bill edits through a service (ERP-026) |

**Session 16 (ERP-024 part 2, 2026-10-25):**
| Check | Result |
|---|---|
| Repository state | Fresh fetch of `escorpyy/namo` `main` = `ddc754f` (part 1 `b7f4882` plus the owner's tracker reconcile); the application files of `b7f4882` are identical to the session 14 patch, so part 2 was rebased onto it with no code conflict (only the tracker differed) |
| Red-first (before 0009 / route) | 23 new tests failed for the right reasons; the controls (drafts, landed recalculation, opening balances, read-only 404) passed |
| Red-first for the review hardening (before 0010 and the code changes) | 4 failures: a stale user (87) logged on a later write, a forged INSERT accepted, an inactive user accepted with 200, plus one failure caused by the previous test's leftover row |
| Full suite `pnpm test:db`, twice | both exit 0; **23 files, 524/524** (490 + 32 reason / API tests + 2 hardening tests); `pnpm build` exit 0; `drizzle-kit generate`: no schema changes, only 0009 and 0010 files untracked |
| Mutation checks, reason rule (0009) | F1 blank reason accepted 1 failure; F2 no-op exemption removed 1 (needed a new test); F3 landed exemption removed 1; F4 exemption too broad 1; F5 delete not gated 4; F6 update not gated 6; F7 cash line parent never posted 1; F8 bill line parent never posted 1; F9 drop a line trigger 2 |
| Mutation checks, read route | R1 limit uncapped 1; R2 `before` ignored 1; R3 company filter removed 4; R5 table whitelist off 2; R6 order lost 3; R7 no next page 1; **R4 `updatedAt` listed survived** (the fixture never changed `updatedAt`), fixture strengthened, then caught (1) |
| Mutation checks, hardening (0010 and code) | H1 drop insert guard 1; H2 guard never refuses 1; H2b guard refuses the audit trigger's own insert 20; H3 no context restore 1; H4 inactive user allowed 2; H5 unknown user allowed 1; H6 lock route unvalidated 2 |
| Not run | GitHub Actions; owner dev-DB migration of 0003-0010; browser/manual UI; concurrency; a legacy `db:push` DB or Supabase for 0009 / 0010; role separation (a non-superuser runtime role) was NOT tested, so the bypass limits in S11 (n) and (q) are stated from the design, not demonstrated; a real posted-document edit through a service (none exists until ERP-026) |


**Session 15 (apply and independently verify ERP-024 part 1, 2026-10-25):**
| Check | Result |
|---|---|
| Repository state | Applied uploaded patch as `b7f4882` on top of `d3621a2`; pushed to `escorpyy/namo` `main` with tracker update on top |
| `pnpm build` | exit 0; TypeScript and Vite production build passed |
| `pnpm exec drizzle-kit generate` | "No schema changes, nothing to migrate" |
| `pnpm test:db`, run 1 and run 2 | both exit 0 on disposable local PostgreSQL 16; **21 files, 490/490 tests** each time |
| Review / not repeated | Review found direct AuditLog INSERTs can be forged by a role with table access; caller actor is untrusted, opening-balance does not reject inactive users, nested savepoint settings persist in the outer transaction. Session 14 reports 12 mutation checks caught; not repeated in session 15 |
| Not run | Owner dev-DB migration, GitHub Actions, browser/manual UI, concurrency |

**Session 14 (ERP-024 part 1, 2026-10-25):**
| Check | Result |
|---|---|
| Repository state | Fresh shallow clone of `escorpyy/namo` `main` = `d3621a2` (tracker commit on top of `624a73c`); sandbox Node 22.23, pnpm 10.28, PostgreSQL 16 |
| Baseline `pnpm test:db` before any change | exit 0; 20 files, **466/466** |
| Red-first: 23 new tests in `tests/db.auditTrail.test.ts` against the unchanged DB | all 23 failed, for the right reasons (no `companyId` / `reason` column, no trigger, user FK still set-null, nothing refused) |
| After migration 0008 and the code changes | 20 passed, 3 failed; the 3 were **my tests' fault**: a bill is written in several steps, so I had expected one log row where the service writes several. Tests changed to assert the user changes exactly once and the first/last action. One test added after a mutation survived (reversal reason). |
| Full suite `pnpm test:db`, twice | both exit 0; **21 files, 490/490** (466 + 24) |
| `pnpm build` / `drizzle-kit generate` | exit 0 / "No schema changes", only the new migration files untracked |
| Mutation checks (rule broken in the live test DB or the code, audit tests must fail, then restored) | M1 drop line trigger 4 failures; M2 drop append-only 2; M3 drop no-truncate 1; M4 no-op skip removed 1; M5 actor ignored 12; M6 reason ignored 5; M7 no cascade company fallback 3; M9 old row not stored 4; M10 service never sets user 3; M11 opening-balance route never sets user 1; **M12 reversal reason dropped survived, test added, then caught (1)** |
| Not run | GitHub Actions; owner dev-DB migration of 0008 (and 0003-0007); browser/manual UI; concurrency; a legacy `db:push` DB or Supabase for 0008; trigger cost on large data; the audit trail through the HTTP purchase routes (covered at service level and for opening balance via the API) |

**Session 13 (apply and independently verify ERP-016, 2026-10-24):**
| Check | Result |
|---|---|
| Repository state | Applied the uploaded patch as commit `624a73c` on top of `2869c1b`; pushed to `escorpyy/namo` `main` with this tracker update on top |
| `pnpm build` | exit 0; TypeScript and Vite production build passed |
| `pnpm exec drizzle-kit generate` | "No schema changes, nothing to migrate" |
| `pnpm test:db`, run 1 and run 2 | both exit 0 on local PostgreSQL 16; **20 files, 466/466 tests** each time |
| Not run by session 13 | Owner dev-DB migration, browser/manual UI, GitHub Actions, concurrency tests, mutation checks (the session 12 patch records 7 caught) |

**Session 12 (ERP-016, 2026-10-24):**
| Check | Result |
|---|---|
| `git clone` (shallow) | `escorpyy/namo`, HEAD `2869c1b` |
| Sandbox | Node 22.23, pnpm 10.28, PostgreSQL 16 (system cluster started, password set; throw-away `namoerp_test`) |
| Baseline `pnpm test:db` before any change | exit 0 |
| Baseline detail | 19 files, **444/444 passed** (session 11 had 135 passed / 309 skipped; the skipped DB-backed suites, including the 23 purchase API tests, now run and pass) |
| Red-first: 21 new tests in `tests/db.voucherBalance.test.ts` against the unchanged DB | 12 failed, 9 passed. Every failure was "nothing refused" (an unbalanced voucher accepted); the 9 passes were the accepted cases |
| Migration `0007_voucher_balance.sql` (custom, generated with `drizzle-kit generate --custom`) | applied by `pnpm db:migrate` |
| First run after the migration | 3 failures, all **my test helper's fault**: `SET CONSTRAINTS ALL IMMEDIATE` stays on for the rest of the transaction, so later edit steps were checked at once; helper now switches back to DEFERRED |
| Full suite `pnpm test:db` twice | both exit 0; **20 files, 466/466** (444 + 22) |
| Drift check / build | `drizzle-kit generate`: no schema changes; `pnpm build` exit 0 |
| Pre-flight of 0007 | with triggers dropped and one unbalanced voucher planted: migration block stopped with "these journal vouchers are not balanced: JournalVoucher#126" (planted data removed afterwards); on clean data it passes silently |
| Mutation checks (rule broken in the live test DB, `tests/db.voucherBalance.test.ts` must fail, rule restored) | M1 drop journal trigger: 9 failures; M5 drop cash/bank trigger: 3; M4 trigger not deferred: 9; M3 tolerance of 0.01: 2; M2 ignore the voucher a line left: 1 (after test fix); M6 ignore the voucher a line joined: 1 (after test fix); M7 check only the first voucher id: 1. **Two survivors led to test fixes:** M2 passed because the second voucher in my test started unbalanced (right result, wrong reason); M6 passed because no test made only the receiving voucher unbalanced. Both tests were fixed or added, then M2/M6/M7 were caught |
| Not run | GitHub Actions; owner dev-DB migration; browser/manual UI; concurrency; a legacy `db:push` DB or Supabase for 0007; the purchase screens |

**Session 11 (purchase API/UI, 2026-10-24):**
| Check | Result |
|---|---|
| Repository state | `main` at feature commit `23001a6`; patch commit pushed successfully to `escorpyy/namo` |
| Dependency install | `npm install --no-save --package-lock=false`; no tracked dependency or lockfile changes |
| `npm run build` | exit 0; TypeScript check and Vite production build passed |
| `npm test` | exit 0; **135 passed, 309 skipped** (3 test files passed, 16 skipped; 19 files / 444 tests total) |
| Why tests were skipped | No `TEST_DATABASE_URL` or `DATABASE_URL`; all API/DB integration suites, including the new 23 purchase API tests and purchase service DB tests, were skipped |
| Not run | `pnpm test:db`, owner dev-DB migration, GitHub Actions for `23001a6`, browser/manual UI verification, mutation checks, concurrency tests |

**Session 10 (immutability decision, 2026-10-22):**
| Check | Result |
|---|---|
| `git clone` (shallow) | `escorpyy/namo`, HEAD `f6b8417` (tracker only, on top of `1079c7d`) |
| Read | the whole tracker; `server/db/schema/core.ts` (FiscalYear, AuditLog); grep of `server/db/schema` for lock, closing and status columns; grep of `drizzle/*.sql` and `server` for AuditLog; grep of `server/services/purchase` for edit refusals |
| Findings | `AuditLog` is only a table (`0000_baseline.sql`, line 20): no trigger in any migration and no code uses it; no company lock date column; posted-bill edit refused at `purchaseBill.ts` line 141, confirmed-challan edit refused at `purchaseChallan.ts` line 59 |
| Not run | `pnpm build`, tests, drift check, anything at runtime (no code changed this session) |

**Session 9 (reconciliation after the ERP-018 push, 2026-10-22):**
| Check | Result |
|---|---|
| `git fetch` / `git pull --ff-only` | `c209436` -> `1079c7d` (`erp-018 dberrormapping`, 1 commit by the owner, 5 files: `PROJECT_TRACKER.md`, `server/app.ts`, `server/routes/_util.ts`, `tests/api.company.test.ts`, `tests/api.dbErrors.test.ts`) |
| Code read | `pgError()` in `server/routes/_util.ts` (matches `name === "PostgresError"` through `.cause`, depth 5); `errorHandler` exported from `server/app.ts` (23505 / 23503 / 23514 -> 409, FK message chosen by HTTP method, everything else generic 500); matches decision S8 |
| `pnpm exec drizzle-kit generate` (drift) | "No schema changes, nothing to migrate"; `git status --porcelain drizzle` empty |
| `pnpm build` | exit 0 |
| `pnpm test:db` run 1 and run 2 on `1079c7d` | both exit 0; **18 files, 421/421** each time; 0 occurrences of "Failed query" in the log |
| `it.fails` count | 1 (`tests/api.stockOpening.test.ts`, ERP-017) |
| Not run | GitHub Actions (no access); mutation checks (session 8's 5 checks were not repeated); the dev DB migration; any UI |
| Note | Sandbox needed `apt-get update` before installing PostgreSQL 16 and a restart of the cluster between commands |


**Session 8 (ERP-018, 2026-10-22):**
| Check | Result |
|---|---|
| `git fetch` | `69b5559` -> `c209436` (tracker only). `diff` of `origin/main:PROJECT_TRACKER.md` against my local tracker: **0 lines** (the owner committed it verbatim); local copy dropped, fast-forwarded |
| Probe of the real error shape (throw-away statements, Postgres 16) | top-level `DrizzleQueryError`: `code` undefined, message `Failed query: ...`; `.cause`: `PostgresError` with `code` (23514 raised by a DO block; 22012 for `1/0`; 23502 for a null in `Company.name`) and a clean message. A stopped database gave a plain `Error` with code `ECONNREFUSED` (not a PostgresError) |
| Step 1: export the old handler unchanged (refactor) | `tsc` clean |
| Step 2: 10 new tests in `tests/api.dbErrors.test.ts` against the OLD handler (red) | 9 failed, 1 passed (the `HttpError` control). Reasons read: real 23505 / 23503 (x2) / 23514 answered 500 not 409; unknown errors returned their raw message; the old handler treated a plain object with `code: "23505"` as a duplicate (a false positive I had not known about); 2 tests failed only because `pgError` did not exist yet |
| Step 3: fix; `it.fails` -> `it` in `tests/api.company.test.ts` | the new file 10/10, company file 26/26 |
| Full suite `pnpm test:db`, run 1 and run 2 | both exit 0; **18 files, 421/421** (= 411 + 10). Only one `it.fails` remains (ERP-017) |
| Mutation checks (production file broken, tests must fail, file restored) | M1 handler reads `err.code` again: 6 failures incl. the company API test; M2 FK message always "Cannot delete": 1; M3 raw message on 500: 2; M4 `pgError` without the name guard: 2; M5 `pgError` ignores `.cause`: 6. After restore: 36/36 and the files identical to the good copies |
| Drift check / build | `drizzle-kit generate`: no schema changes; `pnpm build` exit 0 |
| UI dependence | `src/api.ts` shows `data.message` verbatim, so no UI code depends on the old 500 text |
| Not verified | GitHub Actions (rate-limited earlier; not retried); migrations 0003-0006 on the owner's dev DB; the 23514 path through a real API route (no route can reach it today; covered with a real database error fed to the real handler); runtime in a browser |

**Session 7 (re-pull + purchase service audit, 2026-10-22):**
| Check | Result |
|---|---|
| `git fetch` / `git pull --ff-only` | `dbf5b4b` -> `69b5559` (1 commit by the owner, 23 files, +14,422 lines); upstream did not touch `PROJECT_TRACKER.md` |
| `pnpm install --frozen-lockfile` | OK |
| `pnpm exec drizzle-kit generate` (drift) | \"No schema changes\"; `git status --porcelain drizzle` empty |
| `pnpm build` | exit 0 |
| `pnpm test:db` run 1 and run 2 | both exit 0; **17 files, 411/411 passed** each time |
| Count check | 411 = 338 + 26 (`db.purchaseOrderChallan`) + 32 (`service.purchase`) + 15 (`purchase.calc`) |
| Posting path read | `server/services/purchase/purchaseBill.ts` lines ~255-380: Dr = Cr compared in app code (`dr !== cr` -> HTTP 500, nothing posted); fiscal year checked by `resolveFiscalYear` (exists, active, not closed, date inside); reversal swaps Dr/Cr |
| Database enforcement check (live test DB catalog) | `JournalVoucher` and `JournalVoucherLine` have only the `namo_company_consistency` trigger and no CHECK/UNIQUE constraints besides keys and the two unique indexes: **no DB-level balance or immutability** |
| Consumers | grep of `server`, `src`, `shared` for `services/purchase`: no route or UI uses it; routes folder has no purchase file |
| Concurrency | no `Promise.all` / concurrent test in `tests/service.purchase.test.ts`; numbering uses an advisory lock, bill locking uses `FOR UPDATE` (read, not stress-tested) |
| Not run | GitHub Actions (rate-limited); mutation checks of the 73 new tests; dev-DB migration; runtime server/UI; legacy and dirty-data upgrade paths for 0006 |

**Session 6 (fresh clone + reconciliation, 2026-10-22) — superseded by session 7 for current counts (338 then; 411 now):**
| Check | Result |
|---|---|
| `git clone https://github.com/escorpyy/namo` | OK; `main` = `dbf5b4b`; branches: `main`, `claude/purchase-bill-schema`; clean tree |
| Sandbox | Node 22.22.2, pnpm 12.14.0, PostgreSQL 16 installed via apt (throw-away DB `namoerp_test`) |
| `pnpm install --frozen-lockfile` | OK |
| `pnpm exec drizzle-kit generate` (CI drift check) | \"No schema changes, nothing to migrate\"; `git status --porcelain drizzle` empty |
| `pnpm build` (tsc --noEmit + vite build) | exit 0, 1602 modules, built in ~3 s |
| `pnpm test:db` run 1 (migrate 0000-0005, seed, vitest) | exit 0; **14 files, 338/338 passed** |
| `pnpm test:db` run 2 (immediately after) | exit 0; **14 files, 338/338 passed** (shows repeatability) |
| Count check | 338 = 317 (session 5) + 21 (`tests/db.purchaseBill.test.ts`) |
| Known defects still present | `it.fails` at `tests/api.stockOpening.test.ts:189` (ERP-017) and `tests/api.company.test.ts:169` (ERP-018); handler in `server/app.ts` still reads `err.code`; `express.json()` still default |
| Purchase Bill structure | `drizzle-kit` listed `PurchaseBill` (31 cols, 12 indexes, 10 FKs), `PurchaseBillLine` (19 / 6 / 5), `PurchaseBillImportDetail` (20 / 2 / 1); 8 non-internal triggers on the three tables in the test DB; no route, service or UI references them (grep of `server`, `src`, `shared`) |
| GitHub Actions status | **Not read**: unauthenticated API call returned \"rate limit exceeded\" |

**Session 6 not verified:** GitHub Actions; migrations 0003-0005 on the owner's dev DB, on a legacy `db:push` DB, or over dirty data; the server running end to end (`pnpm start`) and any UI; mutation checks of `tests/db.purchaseBill.test.ts` (I did not break any rule to prove those 21 tests fail when they should; the file was read for coverage only); concurrency; lint (no linter configured). The expected stderr noise in the test log (a Postgres foreign-key error dump) comes from the ERP-018 known-defect path and did not fail anything.

**Session 5 (ERP-014 tests, 2026-10-22):**
| Check | Result |
|---|---|
| Fresh clone of GitHub `a2e6a31`; sandbox PostgreSQL 16, pnpm 12.14.0, Node 22; `pnpm test:db` before adding anything | 191/191 pass (8 files) |
| New test files | product 31, stock opening 44, sub ledger 11, user access 14, company/branch/fiscal year 26 = **126**. Full suite **317/317** (13 files) |
| First runs: failures read before changing anything | 2 real findings, 2 test mistakes (mine). Findings: stock-opening 5000-row cap unreachable (500 from the 100 KB body limit); deleting a company's Retained Earnings GL answers 500 with SQL text, traced to `err.cause.code` vs `err.code` (probe: FK 23503, unique 23505, trigger 23514 all wrapped, `err.code` undefined). Test mistakes: an upper-case random tag compared with a lower-cased e-mail; a sandbox Postgres that had stopped |
| Mutation checks (rule broken in production code, tests must fail, file restored, `git status` clean) | product: 2 rules -> 4 failures. stock opening: value check 2, locked-year check 1, duplicate key 5, reconciliation 5. sub ledger: ledger must require sub ledgers 2. user access: duplicate / exclusivity 3. branch: one head office 2. fiscal year: overlap 4, closed year frozen 1. company: VAT No required 1 |
| Clean-up | after a full `pnpm test:db`, two more runs of the five files: table row counts identical to the seeded baseline each time (2 companies, 3 branches, 2 fiscal years, 12 account groups, 18 ledgers, 2 sub ledgers, 2 users, 3 access rows, 6 products, 2 stock rows) |
| Known-defect tests | 2 `it.fails` (ERP-017, ERP-018), counted among the 317 passing |

**Session 5 not verified:** the patch on the owner's Windows machine; GitHub Actions for `7547005`, `a2e6a31` and the ERP-014 commit (API rate-limited from the sandbox); any UI screen (Product, Stock Opening, Sub Ledger, User Access, Company, Branch, Fiscal Year); concurrent requests; the 23514 case through an API route (shown only at the database layer).

**Session 4 (ERP-015 + runner fix):**
| Check | Result |
|---|---|
| Exposure map from the catalog | 21 tables with `companyId`, 22 direct links, ~50 more on child tables; classified 43 tables: 41 registered (tenant or derived), 2 global (`User`, `AuditLog`) |
| Probe (rolled back) before the fix: company-2 `OpeningBalance` on a company-1 ledger | accepted by the DB |
| New `tests/db.companyConsistency.test.ts` against the pre-fix DB | 15/15 red. Reasons: 10 "bad data accepted", 5 "registry/trigger missing". Two fixture bugs (wrong-reason failures: duplicate names, unique-key collision) found by reading the messages and fixed before proceeding |
| After migration 0002: full suite | **177/177 PASS** (7 files); seed runs with all triggers active |
| Mutation checks on the live DB: drop one trigger; delete one registry rule; neutralize the trigger function | all detected (3, then 5 cumulative incl. the completeness test and the table's behavior test, then 12 failures) |
| Legacy `db:push`-built seeded DB: `db:baseline` -> `db:migrate` | 44 triggers (3 + 41), 3 migrations recorded, audit 0 violations, seed idempotent afterwards |
| Dirty DB (planted cross-company `OpeningBalance`, and separately an owner-less `SubLedger`) | migration **refused** and named the rows (`OpeningBalance#8.branchId/.fiscalYearId/.generalLedgerId`; `SubLedger#3.(owner)`); 0 triggers, no `namo` schema, only baseline recorded (0001 rolled back too) |
| Fresh-repo CI replay, `CI=true`: install --frozen-lockfile, drift check, migrate, seed, build, test | all exit 0; **177/177** |
| **Bug found and fixed:** `pnpm test:db` (ERP-003 version) reset only `public`; the migration history in schema `drizzle` survived, so every run after the first failed in seed ("relation User does not exist"). Reproduced, fixed (now also drops `drizzle` and `namo`), then run twice in a row | 162/162 both runs (before ERP-015 tests added); 177/177 afterwards |

**Not verified / not run:** ERP-003/ERP-015 steps on real GitHub Actions; the baseline path on the owner's actual dev DB; behavior under truly concurrent transactions (design reasoned, not stress-tested); trigger overhead on large data (not measured); migrations on Supabase/Neon; rollback/down migrations (none; recovery = restore from backup, and no backup/restore procedure exists yet); lint; (the browser check of the two term screens was done by the owner on 2026-10-22).

**Manual verification still required:** owner to run `pnpm db:migrate` on the dev DB (0003-0010; sessions 15 and 16 tested migrations only on a disposable local database; investigate any existing AuditLog rows before migration 0008); manually check Purchase Order, Challan, and Bill screens; check GitHub Actions for `b7f4882` and the part 2 commit. Purchase Term / Sales Term screens: **verified by the owner on 2026-10-22.**

---

## H. Change log

### 2026-10-20 — Session 1 — ERP-001 + initial audit
- Found `main` non-compiling (`6c567d8` wiped `shared/masters.ts`). Restored; added `termMaster()`; created this tracker. Pushed as `dc3a184`.

### 2026-10-20 — Session 2 — ERP-004
- Vitest + 154 tests, CI workflow, `pnpm test:db`, `server/app.ts` split, pnpm cleanup. Pushed as `0fd03ab`; first CI run green.

### 2026-10-20/21 — Session 3 — ERP-003
- Committed migrations (baseline + account-hierarchy triggers), `db:migrate`/`db:baseline`, FK rename, 23514 -> 409 (**intended; found not to work at runtime in session 5, see ERP-018**), CI drift check. Now on GitHub (`7547005`).

### 2026-10-21 — Session 4 — ERP-015
- Registry-driven company consistency for all tenant tables (migration 0002, 15 tests). Fixed the `test:db` second-run bug. Rewrote one ERP-003 control test to match the stricter "company never changes" rule.
- Verification: section G. Now on GitHub (`7547005`).

### 2026-10-21 — Session 4 — ERP-014 (part 1)
- Party tests (14). Pushed as `a2e6a31`.

### 2026-10-22 — Session 5 — ERP-014 (rest)
- Added 126 API tests (product, stock opening + reconciliation, sub ledger, users + user access, company / branch / fiscal year); suite now 317. No production code changed. Found and recorded two defects as `it.fails` tests: ERP-018 (database errors answered 500 with SQL text), ERP-017 (stock opening large saves answer 500). Tracker corrected: commit state of ERP-003/015, module statuses, owner actions, stale "no migrations committed".
- Owner actions: baseline refused (history existed), migrate applied, both term screens verified, `test:db` x2 running (result not reported).
- Verification: section G. **Commit hash: none yet (patch); the tests were later merged as `60a1cd0`.**

### 2026-10-22 — Session 6 — verification and tracker reconciliation (no code changed)
- Fresh clone of `dbf5b4b`. Found the tracker one merge behind: the session-5 test patch was already merged (`60a1cd0`) and a Purchase Bill schema (4 commits, migrations 0003-0005, 21 DB tests) had been added by another session. Audited the schema and tests (read, plus counts from the live test DB), reproduced the CI steps (drift check, build, tests x2): all green, 338/338. Re-confirmed ERP-017/ERP-018 still present. Added ERP-020, ERP-021, decision S6, module row, risks and verification record.
- Files affected: `PROJECT_TRACKER.md`. **Commit hash: none (not committed).**

---

### 2026-10-22 — Session 7 — re-pull after `69b5559`, purchase service audit (no code changed)
- Pulled the owner's new commit (Purchase Order + Challan tables, migration 0006, purchase service layer, 73 tests). Re-ran drift check, build and tests twice: 411/411. Read the posting/reversal path and checked the database catalog: voucher balance and immutability are still not enforced by the database. Recorded: module rows, ERP-005 reframed (generalise the private writer), ERP-016 urgency up, ERP-020 narrowed to API/UI/stock accounting, new ERP-022, decision S7, an inventory-method question for the owner. ERP-009 reworded.
- Files affected: `PROJECT_TRACKER.md`. **Commit hash: committed by the owner as `c209436`.**

### 2026-10-22 — Session 8 — ERP-018
- Re-pulled (`c209436`, tracker only; identical to my session-7 tracker). Implemented ERP-018 red-first: `pgError()` + rewritten, exported `errorHandler`; 10 new tests; `it.fails` for ERP-018 became a plain test. 421/421 twice; 5 mutation checks caught. Recorded the three behaviour changes, decision S8, new ERP-023. No schema or migration change.
- Files affected: `server/app.ts`, `server/routes/_util.ts`, `tests/api.company.test.ts`, `tests/api.dbErrors.test.ts` (new), `PROJECT_TRACKER.md`. **Commit hash: `1079c7d` (committed and pushed by the owner).**

### 2026-10-22 — Session 9 — reconciliation after the ERP-018 push (no code changed)
- Pulled `1079c7d`, read the commit, re-ran drift check, build and the suite twice (421/421) on the pushed code, and updated this tracker: ERP-018 marked committed, working-tree and owner-action lines corrected, session 9 verification record and handoff added. A second, independent ERP-018 implementation (a separate `server/dbErrors.ts` and 21 tests, 432 passing) had been prepared before the pushed commit was seen; it was discarded as redundant. Its one extra idea, a generic message from `/api/health`, is already recorded in ERP-023.
- Files affected: `PROJECT_TRACKER.md`. **Commit hash: none (delivered as a patch).**

### 2026-10-22 — Session 10 — immutability decision (no code changed)
- Fresh clone (`f6b8417`). The owner chose the QuickBooks / Xero model for now (editable in an open period with an audit log; a closing date; override by password or admin permission) and an IRD edition later as a separate version. Recorded as decision S9. Read the code to see what exists (`AuditLog` table unused, no lock date, purchase service refuses edits of posted bills). Narrowed ERP-016 to the database-enforced Dr = Cr; reworded ERP-005 and ERP-007; added ERP-024 to ERP-027; updated risks, module rows and the order of next actions. The owner then answered the four design questions: a reason is required on edit; for the other three he said "best option", so I chose and recorded them in S9 as open to change.
- Files affected: `PROJECT_TRACKER.md`. **Commit hash: none (delivered as a patch).**


### 2026-10-24 — Session 11 — purchase API/UI integration and tracker reconciliation
- Applied the uploaded purchase CRUD patch and pushed feature commit `23001a6` to `main`: purchase API routes, order/challan/bill screens, shared form components, and 23 API tests.
- Verification: `npm run build` passed. `npm test` passed 135 runnable tests; 309 DB-backed tests were skipped because no `TEST_DATABASE_URL`/`DATABASE_URL` was configured. No manual UI check, dev-DB migration, CI status check, mutation check, or concurrency run was performed.
- Updated current status, ERP-020, verification record, and handoff. **This tracker update is committed and pushed separately in the same session.**
### 2026-10-24 — Session 12 — ERP-016 (database-enforced voucher balance)
- Fresh clone (`2869c1b`). Ran the full suite against a real Postgres 16 test DB: 444/444, which closes the session 11 gap (309 skipped tests). Implemented ERP-016 red-first: migration 0007 (deferred constraint triggers on both voucher line tables, readable 23514 message, pre-flight on dirty data) and 22 tests. 466/466 twice, drift clean, build exit 0, 7 mutation checks caught (two survivors exposed weak tests that I fixed). Recorded decision S10; ERP-016 done; next action now ERP-024.
- Files affected: `drizzle/0007_voucher_balance.sql`, `drizzle/meta/0007_snapshot.json`, `drizzle/meta/_journal.json`, `tests/db.voucherBalance.test.ts`, `PROJECT_TRACKER.md`. Initially delivered as a patch; applied and pushed in session 13 as `624a73c`.


### 2026-10-24 — Session 13 — apply, verify, and push ERP-016
- Applied the uploaded patch as commit `624a73c` on top of `2869c1b`. Independently ran `pnpm build`, `pnpm exec drizzle-kit generate` (no schema changes), and `pnpm test:db` twice on local PostgreSQL 16; both runs passed 20 files / 466 tests.
- Reconciled the tracker with the pushed change and current verification. No application code was changed beyond the supplied migration and test patch.
- Owner dev-DB migration, browser/UI verification, GitHub Actions status, and concurrency checks remain open. Session 12 reported seven mutation checks caught; they were not repeated in session 13.

### 2026-10-25 — Session 14 — ERP-024 part 1 (audit trail)
- Fresh clone (`d3621a2`), baseline 466/466. Implemented red-first: migration 0008 (`AuditLog` companyId + reason, changedBy restrict, generic `namo.audit_row` trigger on 10 financial tables, append-only guard), `server/db/audit.ts`, `inActorTx` in the purchase services, user setting in the opening-balance save, 24 tests. 490/490 twice, build and drift check clean, 12 mutation checks caught (one survivor led to a new test). Recorded decision S11; ERP-024 part 1 done, remainder listed; next action ERP-025.
- Files affected: `drizzle/0008_audit_trail.sql`, `drizzle/meta/0008_snapshot.json`, `drizzle/meta/_journal.json`, `server/db/schema/core.ts`, `server/db/audit.ts` (new), `server/services/purchase/{common,purchaseBill,purchaseChallan,purchaseOrder}.ts`, `server/routes/openingBalance.ts`, `tests/db.auditTrail.test.ts` (new), `tests/db.companyConsistency.test.ts` (comment only), `PROJECT_TRACKER.md`. **Commit hash: none (delivered as a patch).**


### 2026-10-25 — Session 15 — apply and push ERP-024 part 1
- Applied the uploaded patch as commit `b7f4882` on top of `d3621a2`; independently ran `pnpm build`, Drizzle generation check (no schema changes), and `pnpm test:db` twice on disposable local PostgreSQL 16; both runs passed 21 files / 490 tests.
- Updated the tracker with current verification and review caveats: direct AuditLog inserts can be forged by a role with write access; actor identity remains caller-supplied; nested savepoint settings persist in the outer transaction; opening-balance actor validation is weaker than the purchase routes.
- Session 14 reports 12 mutation checks caught; not repeated in session 15. Owner dev-DB migration, GitHub Actions, browser/UI, and concurrency checks remain open.

### 2026-10-25 — Session 16 — ERP-024 part 2
- Rebased onto `ddc754f`. Added migration 0009 (reason required to change or delete a posted document) and the read-only `GET /api/audit`; then, from the session 15 review, migration 0010 (a plain INSERT into `AuditLog` is refused), restoring the caller's audit context after a nested service call, and active-user validation on the opening-balance routes. 34 new tests and one rewritten; suite 524/524 twice; build and drift clean; 28 mutation checks, two survivors fixed by stronger tests. S11 extended (k) to (q). ERP-024 is done except the follow-ups listed in its row.
- Files affected: `drizzle/0009_audit_reason.sql`, `drizzle/0010_audit_insert_guard.sql`, `drizzle/meta/0009_snapshot.json`, `drizzle/meta/0010_snapshot.json`, `drizzle/meta/_journal.json`, `server/routes/audit.ts` (new), `server/db/audit.ts`, `server/services/purchase/common.ts`, `server/routes/openingBalance.ts`, `server/app.ts`, `tests/db.auditReason.test.ts` (new), `tests/api.audit.test.ts` (new), `tests/db.auditTrail.test.ts`, `PROJECT_TRACKER.md`. **Commit hash: none (delivered as a patch).**

### 2026-10-27 — Session 17 continued — push ERP-024 part 2
- Applied session 16 patch as `f6e6714` and committed initial-posted-child guard and audit API validation fixes as `351989c` on 2026-10-25; pushed both application commits to `main` on 2026-10-27 with this tracker update.
- Fixed INSERT and inbound reparenting coverage for posted children; scoped legitimate purchase voucher/reversal inserts to an exact table and parent. Added PostgreSQL range and duplicate-query validation tests. Kept the landed-cost-only reason exception as an explicit broad policy carve-out.
- `pnpm test:db` passed twice (23 files / 533 tests each), `pnpm build` passed, Drizzle generation had no schema changes (runs completed 2026-10-25). Session 16 mutation checks were not repeated.


---

### 2026-11-17 — Session 21 — account side panel, Sales Invoice completion, tests
- Pushed `1d580ca` (account side panel), `ed27247` (Sales Invoice: Drizzle schema matching migration 0028, migration meta 0028–0029, number-series/audit registration, api.ts merged with the panel API) and `10e90a5` (Sales Invoice tests; `listSalesInvoices` accepts an optional `tx`).
- Verified: typecheck clean; `pnpm test:db` 878/878.
- Later in session 21: Sales Invoice screen rebuilt on the shared workspace/grid components and made single-screen with a customer panel and terms dialog (see section B); `pnpm test:db` 884/884, production build passes.
- Known fragility: `api.journalVoucher` test can leave vouchers in the seeded company, so `api.company` delete tests can fail if run after it (pre-existing test-order issue).

## HANDOFF (end of session 21)
**Open:** manual UI checks, dev-DB migration, GitHub Actions, Sales Invoice period-lock/number-series tests, bill-wise adjustment or Ledger report next.

---

## HANDOFF (end of session 19)

**Accomplished:** Commit `743d5cf` is on GitHub `main`. Implemented linked supplier service invoices for import goods bills, CIF versus landed-only treatments, a keyboard-accessible Import Cost Assessment screen/API, exact value/quantity allocations, and persisted product-wise assessment snapshots. Existing additional-bill allocations are reconciled into final landed values but remain outside CIF. Periodic purchase postings remain Dr Purchase / Cr Supplier; the assessment adds no GL voucher. Database guards serialize active assessment changes with linked source/additional bill posting, reversal, treatment/link changes and already-posted inserts; the assessment tables are audited and period-locked.

**Verification:** latest fresh PostgreSQL 16 run: 591/591 tests across 28 files; production build and Drizzle metadata check passed. Migration chain 0013–0016 applied in the test database.

**Open:** apply/verify migrations on the owner dev DB; manually test the purchase and assessment screens; check GitHub Actions; run ERP-022 mutation/concurrency checks; complete ERP-026 posted-bill editing with assessment-basis handling. Auth, privileged DB-role separation, lock-date/audit screens, ERP-005/007/017 remain open.

**Repo state:** application commit `743d5cf` is pushed to `main`; this tracker update is a separate documentation commit.

**Next:** owner migration and UI verification, then ERP-022 assessment/source concurrency tests and ERP-026. The inventory-policy question is resolved as periodic.

---

## (superseded) HANDOFF (end of session 18)

**Accomplished:** ERP-025 built and verified as a patch on `0510b84`: `CompanyLock` table with scrypt password hash, database trigger refusing creates/edits/deletes of covered documents dated on or before the lock date, one-request-at-a-time override with password and reason, `AuditLog.lockOverride`, `GET/PUT /api/period-lock`, `lockOverride` on the purchase-bill routes, purchase-service pre-checks. 579/579 twice, build and drift clean, 12 mutation checks caught. Decision S12 records the design.

**Not accomplished / open:** patch not yet applied or pushed; GitHub Actions, owner dev-DB migration 0003-0011 and browser/UI checks unconfirmed; no lock-date screen; admin-permission override needs ERP-002; no password attempt limit; ERP-005 must call `guardPeriod`; ERP-026 must pass the reason and handle the lock when it allows editing posted bills; lock date vs `FiscalYear.isClosed` relation to be settled in ERP-007.

**Repo state:** GitHub `main` = `0510b84`, unchanged by me; the work is one patch.

**Next task:** apply the patch, then ERP-026, ERP-005, ERP-017, ERP-022, ERP-020; ERP-007 can follow. Owner decision on the inventory method remains needed before stock-accounting work.

---

## (superseded) HANDOFF (end of session 17)

**Accomplished:** Applied and pushed ERP-024 part 2 (`f6e6714`) and posted-child/audit-query hardening (`351989c`). Posted-document change reasons now cover child INSERTs and inbound reparenting; legitimate initial posting/reversal uses an exact scoped table/parent context. The audit API rejects out-of-range IDs and repeated filters. Full DB-backed suite passed 533/533 twice; build and drift check passed.

**Not accomplished / open:** owner dev-DB migration 0003-0010, GitHub Actions check, browser/UI verification, concurrency and mutation checks remain open. No audit screen; actor identity is still caller-supplied (ERP-002); DB owner/superuser privileges bypass triggers; orders/challans/stock openings are not audited; ERP-026 must pass the reason on posted-bill edits. The landed-cost-only no-reason exemption is a deliberate broad policy carve-out.

**Repo state:** GitHub `main` has the ERP-024 part 2 and hardening commits (`f6e6714`, `351989c`) plus this tracker update; working tree is clean.

**Next task:** ERP-025 (company lock date, with override and reason), then ERP-026, ERP-005, ERP-017, ERP-022, ERP-020; ERP-007 follows ERP-025. Owner decision on the inventory method remains needed before stock-accounting work.

---

## (superseded) HANDOFF (end of session 16)

**Accomplished:** ERP-024 part 2, as one patch on top of `ddc754f`: a reason is now required to edit or delete a posted document (database-enforced), `GET /api/audit` reads the log per company, a plain INSERT into `AuditLog` is refused, a nested service call no longer leaves its user or reason behind, and the opening-balance routes reject unknown or inactive users. 524/524 twice, build and drift clean, 28 mutation checks caught.

**Not accomplished / open:** patch not yet applied or pushed; no log screen; the actor is still caller-supplied (ERP-002); database-owner access bypasses the log (role separation not built or tested); orders / challans / stock openings not audited; ERP-026 must pass the reason when it adds editing of posted bills. Owner dev-DB migration (0003-0010), GitHub Actions, browser/UI and concurrency checks remain open.

**Repo state:** GitHub `main` = `ddc754f`. The session 16 changes are one patch on top of it.

**Next task:** apply the patch, then ERP-025 (lock date, with override and reason), ERP-026, ERP-005, ERP-017, ERP-022, ERP-020; ERP-007 after ERP-025. Owner decision still needed on the inventory method.


---

## (superseded) HANDOFF (end of session 15)

**Accomplished:** Applied ERP-024 part 1 as `b7f4882` and pushed it with the tracker update to `main`. Migration 0008 logs changes to 10 selected financial tables; `pnpm build` passed, Drizzle reported no schema changes, and the PostgreSQL 16 full suite passed 490/490 twice.

**Not accomplished / open:** Direct AuditLog INSERTs can be forged by a database role with table access; transaction-local actor/reason values persist after nested savepoint release; opening-balance audit accepts an inactive but existing user id. Reasons for posted-document changes, audit reads, and audit of orders/challans/stock openings remain open. Owner dev-DB migration, GitHub Actions, browser/UI and concurrency checks were not performed in session 15. Session 14's 12 mutation checks were not repeated.

**Repo state:** ERP-024 commit `b7f4882` and this tracker update are pushed to GitHub `main`; working tree is clean.

**Next task:** Harden AuditLog insertion privileges/actor context and validate the opening-balance actor before treating this log as tamper-proof; then ERP-025 (lock date), ERP-026, ERP-005, ERP-017, ERP-022, and ERP-020. ERP-007 follows ERP-025. Owner decision still needed on the inventory method.

---

## (superseded) HANDOFF (end of session 14)

**Accomplished at end of session 14:** ERP-024 part 1 was written and verified locally: migration 0008 adds a database trigger audit trail for selected financial tables, with company, actor and reason; the log blocks UPDATE/DELETE/TRUNCATE. The suite passed 490/490 twice, build and drift check were clean, and the patch author reported 12 mutation checks caught.

**Open at end of session 14:** patch not yet applied or pushed; reason-required rule for posted documents, audit reads, and auditing orders/challans/stock openings were not built; owner dev-DB migration, browser check, GitHub Actions and concurrency checks remained unconfirmed. ERP-002 was still deferred.

**Repo state at end of session 14:** GitHub `main` = `d3621a2`; ERP-024 was delivered as a patch.

**Next task at end of session 14:** apply the patch, then ERP-025 (lock date, with override and reason), ERP-026, ERP-005, ERP-017, ERP-022, ERP-020; ERP-007 after ERP-025. Owner decision still needed on the inventory method.

---

## (superseded) HANDOFF (end of session 13)

**Accomplished:** Applied ERP-016 as `624a73c` and pushed it to `main`. The database now refuses unbalanced journal and cash/bank vouchers at commit while allowing balanced line rewrites in one transaction. `pnpm build` passed, Drizzle reported no schema changes, and the full Postgres 16 suite passed 466/466 twice. The tracker now records the verified status.

**Not accomplished / open:** Owner dev-DB migration (0003-0007), browser verification of purchase screens, and GitHub Actions status remain unconfirmed. No concurrency checks were run in session 13. ERP-002 is still deferred; the inventory-method decision remains open. The session 12 patch reports seven mutation checks caught; these were not repeated in session 13.

**Repo state:** ERP-016 commit `624a73c` and this tracker update are pushed to GitHub `main`; working tree is clean.

**Next task:** ERP-024 (audit trail; decide `AuditLog` company scope first), then ERP-025, ERP-026, ERP-005, ERP-017, ERP-022, ERP-020; ERP-007 after ERP-025. Owner decision still needed on the inventory method before stock-accounting work.

---

## (superseded) HANDOFF (end of session 12)

**Accomplished:** ERP-016 done: the database now refuses, at commit, any journal or cash/bank voucher whose debit total differs from its credit total, while edits that rewrite the lines inside one transaction pass (S9). 22 new tests; suite 466/466 twice; migration 0007 applies, pre-flight refuses dirty data. The DB-backed purchase tests that session 11 could not run pass (444/444 before the change).

**Not accomplished / open at end of session 12:** patch not yet committed or pushed at that point; GitHub Actions status unread; migrations 0003-0007 not confirmed on the owner's dev DB; purchase screens not checked in a browser; no concurrency run; ERP-002 still deferred; the inventory-method decision still open.

**Repo state at end of session 12:** GitHub `main` = `2869c1b`; the ERP-016 patch was delivered but not yet applied.

**Next task at end of session 12:** ERP-024 (audit trail; decide `AuditLog` company scope first), then ERP-025, ERP-026, ERP-005, ERP-017, ERP-022, ERP-020; ERP-007 after ERP-025. Owner decision still needed on the inventory method before stock-accounting work.

---

## (superseded) HANDOFF (end of session 11)

**Accomplished:** Purchase Order / Challan / Bill API routes and UI screens were added and pushed as `23001a6`; 23 route tests were added. The production build passed. `npm test` reported 135 passed and 309 skipped because no test database was configured. The tracker now reflects the delivered API/UI layer and the remaining risks.

**Not accomplished / open:** purchase DB/API/service tests were skipped; owner dev-DB migration and end-to-end/UI verification remain; GitHub Actions status for `23001a6` is unread; mutation/concurrency tests were not run; ERP-002 (auth) is still deferred; the inventory-method decision and stock ledger/accounting remain open.

**Repo state:** Feature commit `23001a6` is pushed to GitHub `main`; this tracker update is committed and pushed on top. Working tree is clean.

**Next task:** Owner to run `pnpm db:migrate` and `pnpm test:db` against the test/dev DB, manually verify the three purchase screens, and check Actions for `23001a6`; then ERP-016 (narrowed to DB Dr = Cr), ERP-024, ERP-025, ERP-026, ERP-005, ERP-017, ERP-022, ERP-020. ERP-007 after ERP-025. Owner decision still needed on the inventory method before stock-accounting work.

---

## (superseded) HANDOFF (end of session 10)

**Accomplished:** Recorded the owner's immutability decision (S9): QuickBooks / Xero style now (edit in an open period, audit log, lock date, override by password or admin permission), IRD edition later as a separate version. Checked what the code already has. Narrowed ERP-016 to the database-enforced Dr = Cr; added ERP-024 (audit trail), ERP-025 (lock date), ERP-026 (edit posted bills) and ERP-027 (IRD edition).

**Not accomplished / open:** no code changed and no tests run; my choices for S9 answers 2 to 4 await the owner's confirmation; GitHub Actions status unread; migrations 0003-0006 on the dev DB unconfirmed; ERP-002 still deferred (so no admin role to check until then).

**Repo state:** GitHub `main` = `f6b8417`, unchanged by me. One patch changes `PROJECT_TRACKER.md` only.

**Next task:** ERP-016 (narrowed), then ERP-024, ERP-025, ERP-026, ERP-005, ERP-017, ERP-022, ERP-020; ERP-007 after ERP-025. Owner decision still needed on the inventory method before ERP-020.

---

## (superseded) HANDOFF (end of session 9)

**Accomplished:** Reconciled the tracker with `main` = `1079c7d`: ERP-018 is committed and closed. Re-verified the pushed commit from a fresh pull: drift check clean, build exit 0, `pnpm test:db` twice, 18 files, 421/421.

**Not accomplished / open:** no application code changed; GitHub Actions status unread (no access); migrations 0003-0006 not confirmed on the owner's dev DB; mutation checks of ERP-018 not repeated (session 8's 5 stand); ERP-016, ERP-005, ERP-017, ERP-022, ERP-020, ERP-023, ERP-002 open.

**Repo state:** GitHub `main` = `1079c7d`, unchanged by me. One patch changes `PROJECT_TRACKER.md` only.

**Next task:** ERP-016 (database-enforced Dr = Cr and posted-voucher immutability; trigger messages written for people with `ERRCODE = 'check_violation'` so ERP-018 turns them into 409), then ERP-005, ERP-017, ERP-022, ERP-020; ERP-023 (P3) any time. Owner decision still needed on the inventory method before ERP-020.

---

## (superseded) HANDOFF (end of session 8)

**Accomplished:** ERP-018 done and verified in the sandbox: database constraint errors now answer a clear 409, unknown errors answer a generic 500 with details only in the log, 10 real-error tests added, the old known-defect test is now a plain test. Suite 421/421 twice, five mutation checks caught.

**Not accomplished / open:** nothing is committed or pushed; GitHub Actions status unread; ERP-017 (large stock-opening save), ERP-016, ERP-005, ERP-002 open; ERP-023 follow-ups recorded; dev DB migrations 0003-0006 unconfirmed.

**Repo state:** GitHub `main` = `c209436`. One patch (`ERP-018.patch`) against it adds the fix, the tests and this tracker; no schema change.

**Next task:** ERP-016 (database-enforced Dr = Cr and posted-voucher immutability), then ERP-005, ERP-017, ERP-022, ERP-020. Owner decision still needed on the inventory method before ERP-020.

---

## (superseded) HANDOFF (end of session 7)

**Accomplished:** `main` at `69b5559` verified from a fresh pull: install, drift check, build, 411/411 tests twice. Tracker reconciled with the new purchase service and its accounting behaviour; risks and priorities updated.

**Not accomplished / open:** no code changed or committed; Actions status unread; migrations 0003-0006 not confirmed on the owner's dev DB; nothing exercised at runtime (no route or UI exists for the new service); the 73 new tests not mutation-checked; ERP-018 / ERP-017 / ERP-016 / ERP-002 open.

**Repo state:** GitHub `main` = `69b5559`, unchanged by me. Updated `PROJECT_TRACKER.md` is **saved in the sandbox working tree and delivered as a file; not committed, not pushed**.

**Next task:** ERP-018, then ERP-016 (DB-enforced Dr = Cr and voucher immutability), then ERP-005, ERP-017, ERP-022, ERP-020. Owner decision needed on the inventory method before ERP-020.

---

- **Bill-wise adjustment (session 21; pushed, DB-verified, browser-checked):** migration 0030 adds `BillSettlement` (a Cash/Bank voucher's amount split over posted sales invoices / purchase bills; exactly one document per row, amount > 0, one row per voucher+document). DB guards: tenant consistency, audit + period lock, only posted documents can be settled, and a posted voucher's settlements cannot change without a change reason. `server/services/billSettlement.ts`: outstanding = total − settlements of posted, not-reversed vouchers (reversing the voucher gives the money back to the invoice); `writeSettlements` validates (receipt→invoices, payment→bills, ≤ outstanding, ≤ line amount, no duplicates) and is re-run at posting so two drafts cannot both use the same balance. API: `GET /api/cash-bank-vouchers/open-documents`; voucher create/update accept `settlements`, voucher GET returns them. UI: with F6 open, the Cash/Bank voucher panel shows the focused customer's unpaid invoices (or vendor's bills) with an amount box each, an Auto (oldest first) button and a settled/advance line; posted vouchers show "Settled against". The Sales Invoice customer panel shows the unpaid total. `tests/service.billSettlement.test.ts` (5 tests). Not done: Journal Voucher settlement, credit/debit notes, ageing report, settlement from the invoice screen.
- **Advances (session 21; pushed, DB-verified, browser-checked):** a receipt (customer) or payment (vendor) amount not settled against bills is an *advance*; available = amount on that ledger − its settlements − its applications. Migration 0031 adds `AdvanceApplication` (source voucher, ledger, one document, amount, date; never edited; DB guard requires a posted voucher and a posted document, and a reason to delete; audit + period lock + tenant checks). Service (`billSettlement.ts`): `openAdvances`, `advanceTotal`, `applyAdvancesFor` (validated: ≤ advance left, ≤ invoice outstanding, no duplicates), `applicationsOf`, `undoApplicationFor` (reason ≥ 3 chars). Outstanding now also subtracts applications; reversing the source voucher returns the money to the invoice. Routes under `/api/cash-bank-vouchers/advances` (list, applications, apply, undo). UI: Sales Invoice customer panel (`CustomerSide.tsx`) shows advance available, lets a posted unpaid invoice use advances (prefilled oldest first) and lists/undoes those used. 2 more tests in `tests/service.billSettlement.test.ts`. **Vendor side (patch 2):** the shared `components/AdvanceBlock.tsx` (advance available, apply to a posted unpaid doc, undo, unpaid total for bills) is now used by both the customer panel (`CustomerSide.tsx`) and the Purchase Bill's Vendor panel (`BillPanels.tsx`); service test for payment advances (8 tests). The Bill screen was only smoke-checked in the browser (no posted bill in the test DB).
- **Outstanding & ageing report (session 21, patch 3):** `ageingReport` (billSettlement.ts) + `GET /api/cash-bank-vouchers/ageing?companyId&kind&asOf`: per customer (invoices) or vendor (bills) the unpaid amount in Not due / 1–30 / 31–60 / 61–90 / Over 90 buckets, with advances shown beside (net = outstanding − advance, may be negative). Age counts from the due date (invoices) or bill date (bills) to the ageing date; payments are counted as of today (not historical). `openDocuments` / `openAdvances` now take an optional ledger (company-wide). Screen `screens/reports/AgeingScreen.tsx`, opened from Reports → Outstanding Reports and Ageing Reports (same screen): Customers/Vendors toggle, ageing date, click a party for its unpaid bills, totals row. Test added; checked in the browser.
- **Journal Voucher bill settlement (session 21, patch 4):** migration 0032 lets a `BillSettlement` come from a Journal voucher as well as a Cash/Bank voucher (exactly one source; guards, period lock and tenant checks updated). A credit on a customer ledger settles that customer's invoices, a debit on a vendor ledger settles its bills; same rules as Cash/Bank (≤ outstanding, ≤ line amount, re-checked at posting, a draft settles nothing). A posted Journal voucher that settles bills cannot be edited (reverse and re-enter); reversing it releases the bills. JV save/get carry `settlements`; JV screen shows the same panel (F6) and a read-only "Settled against" list. Advances are still only taken from Cash/Bank vouchers (a Journal credit beyond the bills is not tracked as an advance). Test added; checked in the browser.
## (superseded) HANDOFF (end of session 6)

**Accomplished:** Fresh clone of GitHub `main` (`dbf5b4b`) verified; tracker reconciled (338/338 then). Superseded by the session-7 handoff above.

---

## (superseded) HANDOFF (end of session 5)

**Accomplished:** ERP-014 finished locally: 126 new API tests (suite 317), every file mutation-checked and self-cleaning. Two real defects found and recorded (ERP-018, ERP-017). Tracker brought in line with the repository (commit state, module statuses, owner actions).

**Not accomplished / open:** the patch is not yet applied, committed or pushed; owner's `pnpm test:db` x2 result not reported; GitHub Actions status of `7547005`, `a2e6a31` and the new commit unchecked; no UI checks beyond the two term screens; ERP-002 (auth) still deferred; no new feature modules.

**Repo state:** GitHub `main` = `a2e6a31`. One patch against it adds five test files and updates this tracker; it changes no production code.

**Next task:** ERP-018 (database error mapping, small, P1), then ERP-005 + ERP-016 (Journal Voucher posting with DB-enforced balance). ERP-017 and ERP-019 are smaller follow-ups.
