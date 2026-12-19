# GL Setup — Implementation Plan

## Goal

Add a company-scoped GL Setup screen for the nine requested roles: Profit and Loss Account, Cash Book, Sales Account, Sales Return Account, Purchase Account, Purchase Return Account, Opening Stock P&L, Closing Stock P&L, and Closing Stock B/S. Each role stores its selected General Ledger and entry-control permissions.

## Approach

- Add a dedicated `GeneralLedgerSetup` table with one row per company and role, a nullable General Ledger reference, explicit permission booleans, and a locked switch. Company ownership and the ledger link are enforced by the existing database company-integrity registry. A migration supplies the table, checks, indexes, integrity registration, and audit trigger.
- Add a dedicated GET/PUT API. GET returns all nine roles, using stable defaults for roles not yet saved. PUT validates the complete set, company-owned active GL references, role keys, and boolean controls, then upserts atomically with actor attribution.
- Implement a compact setup screen in the existing slate/blue ERP visual language. Show the nine roles as rows with a General Ledger picker and clearly labelled entry controls. Provide dirty-state protection, save feedback, and entry-control grouping.
- Enforce saved controls on existing Journal Voucher, Cash/Bank, Sales Invoice, Purchase Bill, Opening Balance, and Stock Opening entry paths. Stock Opening checks the mapped stock roles and affected products’ closing-stock GLs. Reversal postings use the same controls as their source entry type. Include settings for Sales Return and Purchase Return so those workflows can use them when implemented; do not invent missing transaction screens.

## Project structure

- `server/db/schema/accounting.ts` and `server/db/schema/index.ts`: GL setup persistence model and schema export.
- `drizzle/0034_gl_setup.sql`: new table, company-integrity links, audit trigger, and constraints.
- `server/routes/glSetup.ts` and `server/app.ts`: validated setup API.
- `server/services/glEntryControl.ts`: reusable company/GL/entry-type guard.
- `src/api.ts`: typed GL Setup API.
- `src/screens/GLSetupScreen.tsx`, `src/App.tsx`, and `src/components/Sidebar.tsx`: screen, routing, and navigation.
- Tests cover role completeness, persistence, company boundaries, control enforcement, and screen helpers where the existing test harness supports them.

## Design

Reuse Namo’s existing accounting-master design rather than introducing a new visual style: dense, keyboard-friendly ERP tables, familiar slate navigation, blue active states, and clear status messaging. Keep role names prominent, put each role’s chosen ledger beside its entry permissions, and group entry controls as a compact set of labelled toggles. Avoid decorative visuals; use short help text to distinguish a mapping from permission to post through an entry type.

## Constraints

- Setup applies per company, not per branch or fiscal year.
- Existing product-specific account mappings remain authoritative; this setup does not silently rewrite product masters.
- Existing workflows are guarded server-side; toggles for Sales Return and Purchase Return are persisted for when those entry workflows are added.
- Run migrations only against an explicitly local/test database. Never write to a production or shared customer database.

## Benchmark sources

- TallyPrime documents chart-of-accounts grouping, voucher types/classes for preconfigured ledger selection, and audit/edit history: https://help.tallysolutions.com/accounting-in-tally-prime/
- Tally ledger setup documents group classification, opening balances, and the restriction on deleting ledgers already used by vouchers: https://help.tallysolutions.com/article/Tally.ERP9/Creating_Masters/Accounts_Info/Predefined_Ledgers_in_TallyERP.htm
- QuickBooks Online documents account types driving financial reporting, inactive accounts retaining history while preventing new transactions, and locked accounts being excluded from posting selectors: https://quickbooks.intuit.com/learn-support/en-us/help-article/chart-accounts/learn-chart-accounts-quickbooks-online/L2yc6KBob_US_en_US
- Intuit documents required/default accounts and the limits on deactivating special accounts: https://quickbooks.intuit.com/learn-support/en-us/help-article/chart-accounts/manage-default-special-accounts-chart-accounts/L3WvLaIfa_US_en_US


# Keyboard Shortcuts — Implementation Plan

## Scope and approach

Add a functional keyboard-shortcut editor under Settings → Keyboard Shortcuts. Users can create, edit, and remove bindings for common screen actions (save/update, new, edit, search, help), toggling the sidebar, and navigating to ready screens. Screen actions dispatch the app's established keyboard events so current forms keep their existing behavior; sidebar and navigation actions call the app directly. New bindings supplement rather than silently replace the documented defaults.

## Persistence and runtime

Persist the current user's bindings in browser `localStorage`, keyed by user ID, consistent with existing lightweight preferences. Validate and normalize saved data before using it. A shared shortcut utility owns normalization, display labels, the supported action catalog, storage access, and conflict detection. The app-level capture-phase dispatcher checks user bindings before screen listeners; it skips key-recording controls and text composition, prevents the captured custom chord from reaching browser defaults, and dispatches the selected action. Navigation goes through the existing unsaved-change guard.

## Conflict policy

Normalize Ctrl/Command to one portable Ctrl label. Require a modifier for ordinary keys, permit function keys, and reject duplicate custom combinations plus combinations already used by built-in ERP actions or common browser controls. Show actionable inline warnings on the affected rows and disable/guard Save until every binding is conflict-free. Users can cancel/reset a recording or remove a binding to resolve a conflict.

## Project structure and design

- `src/lib/keyboardShortcuts.ts`: action definitions, combination capture/normalization, conflict policy, and per-user localStorage helpers.
- `src/screens/KeyboardShortcutsScreen.tsx`: compact editor in the existing dense slate/blue ERP style, with capture buttons, action selectors, conflict alerts, save/reset feedback, and dirty-state protection.
- `src/components/Sidebar.tsx`: expose ready-screen labels for the navigation-action selector and add the new settings entry.
- `src/App.tsx`: render the settings screen and host the configurable shortcut dispatcher alongside current navigation and sidebar handlers.
- `tests/keyboardShortcuts.test.ts`: verify normalization, duplicate/reserved conflict blocking, and stored-binding validation.

Keep existing hard-coded shortcuts working; the configurable bindings provide additional chords and do not rewrite transaction semantics. The settings are browser-local and per-user, not synchronized across devices.


# NFRS Reporting — SME Implementation Plan

## Goal

Add a new `NFRS Reporting` navigation section with an `SMEs` subsection, then build a data-driven NFRS for SMEs reporting layer over the existing company, fiscal-year, General Ledger, opening-balance, journal-voucher, and cash/bank-voucher engine.

## Approach

- Keep posted ledgers and vouchers as the accounting source of truth; do not copy Excel cell formulas into runtime code.
- Add NFRS statement-line definitions and company/fiscal-year account mappings for balance sheet, profit or loss/OCI, cash flow, changes in equity, and notes.
- Add controlled NFRS adjustment records for revaluation, deferred tax, leases, deferred income, employee benefits, and first-time adoption, with post/reverse/audit behavior.
- Add supporting schedules for PPE, investment property, intangible assets, deferred tax, leases, debtors, payables, related parties, and equity reconciliation.
- Use the committed NFRS workbook as a migration/golden-reference source: import inputs, trial-balance mappings, comparative values, and adjustments, then compare generated reports against it.
- Add report validation for trial-balance balance, balance-sheet equality, cash-flow reconciliation, equity movement, unmapped accounts, broken mappings, and unposted adjustments.

## Project structure

- `src/components/Sidebar.tsx`: `NFRS Reporting` section and nested `SMEs` subsection.
- `src/screens/reports/NfrsSmeReportingScreen.tsx`: SME workspace and module entry point.
- `server/db/schema/`: NFRS mappings, statement definitions, adjustments, schedules, and reconciliation persistence.
- `server/routes/nfrs/`: setup, mapping, adjustment, statement, note, reconciliation, and validation APIs.
- `server/services/nfrs/`: calculation engine, schedules, workbook importer, and validation rules.
- `src/screens/nfrs/`: setup, mapping, adjustment, statement, note, reconciliation, and close screens.
- `tests/nfrs/`: calculation, import, mapping, validation, and company-isolation tests.

## Delivery stages

1. Navigation and SME workspace foundation.
2. Mapping model and generated balance sheet, profit/loss/OCI, and trial-balance reports.
3. Workbook import and golden-reference comparison.
4. NFRS adjustment posting and reversal.
5. Cash flow, changes in equity, notes, reconciliations, and supporting schedules.
6. Validation, period close, exports, and audit package.

## Design

Reuse Namo's dense ERP visual language: slate navigation, blue active states, keyboard-friendly tables, compact report filters, clear posted/draft states, and validation banners. Avoid decorative dashboard graphics; financial clarity and traceability take priority.


# Year-End Profit and Loss Close — Implementation Plan

## Goal and accounting behavior

Add an explicit, reviewable year-end close that moves the calculated fiscal-year result into the company’s mapped `PROFIT_AND_LOSS` General Ledger Setup account. Calculating or refreshing an ordinary report remains read-only. The close is company-wide because `FiscalYear` and GL Setup are company-scoped: preview and post all active branches together, on the fiscal-year end date, in one atomic operation. For every branch, post a balanced Journal Voucher that clears that branch’s revenue and expense ledgers to zero and posts the net profit (credit) or loss (debit) to the mapped P&L clearing ledger. Keep the separate Company retained-earnings field untouched; this operation honors the specifically mapped P&L clearing account and does not claim to implement opening-balance carry-forward.

The close preview shows the mapped account, fiscal-year dates, branch-level results, journal line summaries, and any blocking setup/accounting errors. Posting requires explicit user confirmation. A close record plus linked posted vouchers makes the operation identifiable and prevents duplicate closes. Closing and the fiscal-year `isClosed` transition occur in the same transaction as voucher creation/posting; ordinary posting remains blocked for that fiscal year. Reopen is explicit and reasoned: reverse every linked closing voucher through the existing journal reversal service, update the close history, and reopen the fiscal year atomically so the P&L can be corrected and closed again.

The original P&L statement must remain meaningful after close. Financial-report aggregation will omit active close-generated vouchers from P&L statements only; the posted journals remain in the ledger, trial balance, and balance sheet. Once reopened, close and reversal vouchers net to zero and are included normally. The close service validates that the selected `PROFIT_AND_LOSS` mapping is an active, company-owned equity ledger permitted for journal posting, and that the fiscal year is not already closed. It uses the existing posted transaction/opening-balance calculation and journal save/post/reversal services rather than bypassing accounting rules.

## Project structure

- `server/db/schema/` and `drizzle/`: persist close history and closing-voucher links, with unique/foreign-key constraints and audit-safe status transitions.
- `server/services/yearEndClose.ts`: calculate branch previews, validate the mapping and fiscal-year state, create/post balanced closing vouchers transactionally, and perform reasoned reopen/reversal.
- `server/routes/yearEndClose.ts` and `server/app.ts`: company-scoped preview, close, status, and reopen endpoints with actor attribution and server-side duplicate safeguards.
- `server/services/purchase/common.ts` and `server/services/journalVoucher.ts`: enforce that an active close blocks normal postings and edits/reversals; allow the controlled reopen path to reverse its own vouchers.
- `server/routes/financialReports.ts`: preserve posted-ledger report results by excluding only active, identified close vouchers from P&L calculations.
- `src/api.ts` and `src/screens/reports/FinancialStatementScreen.tsx`: add a P&L-only preview/review/confirm close flow and explicit reasoned reopen action; do not add a report-refresh side effect.
- `tests/`: focused tests for the close arithmetic, duplicate/closed-year safeguards, mapping validation, branch-wide atomicity, reopen reversals, and historical P&L visibility where the current harness supports them.

## Constraints and design

Reuse Namo’s existing dense slate/blue ERP style and journal-voucher audit/period-lock rules. The close journal date is the fiscal-year end date and each branch retains its own journal voucher. The calculation includes fiscal-year opening balances and posted activity through year end. Use two-decimal accounting amounts and do not silently fall back to the retained-earnings mapping or another ledger. Missing, inactive, non-equity, cross-company, locked, or journal-disallowed P&L mappings block posting with an actionable message. The close record is the idempotency/audit anchor; no report calculation creates ledger entries. No production/shared database migration, seed, or journal posting is permitted during development; add migration source only and use a disposable local database if one is explicitly configured.


# Copy Master (company to company) — Implementation Plan

## Goal

Let a user copy setup masters from one company into another, so a new company, branch company or subsidiary starts with the same structure without retyping it. Namo already has a per-record "Copy" button inside one company (`copyMasterForm`); this adds the missing cross-company copy.

## What the benchmarks do, and what Namo takes from them

- TallyPrime copies masters between two open companies (source and destination are both selected), for one group or many at once, to keep group structure and ledgers uniform across subsidiaries and branches and to avoid re-creating masters: https://help.tallysolutions.com/article/te9rel65/Creating_Masters/Accounts_Info/Managing_Groups_in_Multiple_Companies.htm. Tally also records create/alter/delete in an Edit Log: https://help.tallysolutions.com/tally-prime/accounting-and-inventory/groups-in-tallyprime
- QuickBooks Online has no "copy account": Intuit support says an existing account cannot be used to create a new one, and the workaround is to create a second account and merge, which is irreversible and moves all transactions: https://quickbooks.intuit.com/community/reports-and-accounting-5/copying-existing-account-in-chart-of-accounts-60410. Its "copy company" needs an empty target with the same names: https://quickbooks.intuit.com/learn-support/en-us/back-up-data/make-a-copy-of-your-quickbooks-online-advanced-company-formally/01/461773. Transactions have a Duplicate action: https://quickbooks.intuit.com/learn-support/en-us/help-article/vendor-management/copy-data-different-transaction-type-quickbooks/L1WLG7Sjj_US_en_US

Decisions taken from this: Tally's source-to-destination model and hierarchy-preserving copy; QuickBooks' lesson that a copy must never be paired with an irreversible merge.

## Decisions

1. **Create-only, never overwrite or merge.** A record in the target that is the same thing (same name; for ledgers, same name in the same group and parent) is matched, not changed. Identical means "already there"; different (for example another account type) means "conflict", which is reported and skipped.
1a. **Codes are not copied.** Every new record gets the next code from the target company's own Code Numbering rule (its Manual setting falls back to the built-in rule so a copy still works), numbered per parent where the master has one. This keeps each company's numbering its own and means a source code can never collide with the target's. Because codes cannot identify a record any more, matching is by name; the preview shows the new code next to the source code. Nothing existing is edited, so a copy can always be reviewed and, since only new rows are added, is safe to run again.
2. **Preview first.** A dry run shows, per master, what would be created, what already exists and what conflicts (with the reason), using the same planner as the real copy. The real copy re-plans inside the transaction, so a stale preview cannot cause a wrong write.
3. **Masters only.** Balances, vouchers, opening balances, stock, parties (customer/vendor ledgers), products, billing terms, GL Setup, number series and entry controls are not copied in v1. Parties and products carry commercial data and many ledger links and need their own rules.
4. **Pull in what is needed.** Choosing Ledgers also copies the Account Groups and Sub Groups they sit in, and a ledger's parent ledger, flagged as "needed by". Optional links (Sub Area, Agent) are matched by name in the target; if none, the link is dropped with a visible warning.
5. **Safe matching.** Names match without case. A ledger of the same name in another group is a different ledger, never silently re-parented. A new record whose short name is already used by a different one is a conflict (the database would reject it anyway; the preview says so first). A same-name group with another account type is a conflict because it would change reports. One target record matches one source record, so a repeated name is created again, not lost.
6. **One transaction.** All inserts happen in one transaction with the target company locked (advisory lock), so a failure leaves nothing behind and two copies cannot race. The acting user and a reason ("Copy Master from CODE") go to the audit trail through the existing `inActorTx`.
7. **No migration.** No new table; the audit log already records who copied what and why. This keeps the change free of schema risk.

## Cons considered and how the build answers them

- Wrong company picked: source and target are shown by code and name in the confirmation; the same company is refused; a company in the Trash is refused.
- Silent duplication or merging: refused by decision 1; conflicts are listed.
- Half-copied chart of accounts: one transaction; dependencies pulled in automatically.
- Surprise volume: preview counts, plus a hard cap on rows per copy.
- Inactive clutter: inactive rows are skipped unless "Include inactive" is ticked (dependencies are always carried).
- Preview going stale: execution re-plans under the lock.
- Not covered by v1 (recorded as follow-ups): products, terms, GL Setup, parties, number series, entry controls, selecting individual rows, copy-with-rename, a user-access check (the app has no login yet, ERP-002).

## Project structure

- `shared/copyMasters.ts`: the list of copyable masters (order, keys, columns, uniqueness rules) and a pure `planCopy()` that works on plain rows, so it is fully unit tested without a database.
- `server/services/copyMasters.ts`: loads rows, runs the planner, inserts in dependency order inside one transaction.
- `server/routes/copyMasters.ts` and `server/app.ts`: `GET /api/copy-masters/kinds`, `POST /api/copy-masters/preview`, `POST /api/copy-masters`.
- `src/api.ts`, `src/screens/CopyMasterScreen.tsx`, `src/App.tsx`, `src/components/Sidebar.tsx`: Setup → Copy Master screen in the existing dense slate/blue style.
- Tests: `tests/copyMasters.plan.test.ts` (planner) and `tests/api.copyMasters.test.ts` (database: copy, rerun, conflict, rollback, refusals).
