# Namo ERP ToDo

## Keyboard Shortcuts

- [x] **Create and manage shortcuts** — Under Settings → Keyboard Shortcuts, let the current user create, edit, and remove keyboard shortcuts for supported common screen actions, toggling the sidebar, and navigating to ready screens. Capture and display key combinations clearly; saved combinations must trigger the selected action. Keep bindings scoped to the current user in browser-local storage and keep existing default shortcuts working.

- [x] **Warn and restrict conflicts** — Show a clear warning when a shortcut conflicts with another custom binding, an existing built-in ERP shortcut, or a reserved browser shortcut. Do not allow a conflicted set to be saved; disable and guard Save until every conflict has been resolved. Provide a way to remove or re-record a conflicting binding.

## GL Setup

- [x] **Company-level GL role mappings** — Add GL Setup for exactly these roles: Profit and Loss Account; Cash Book; Sales Account; Sales Return Account; Purchase Account; Purchase Return Account; Opening Stock P&L; Closing Stock P&L; Closing Stock B/S. Each role can select a General Ledger from the current company; selections and settings persist per company and load again when the screen is reopened. An unassigned role is permitted until configured. Existing Product GL mappings must not be silently overwritten.

- [x] **Entry controls and safe enforcement** — Each role includes controls for Journal Voucher, Cash/Bank, Sales Invoice, Sales Return, Purchase Bill, Purchase Return, Opening Balance, and Stock Opening, plus a Locked control. Save is atomic; server validation rejects malformed roles, missing/duplicate role rows, inactive or cross-company GLs, and invalid control values. For currently implemented entry paths, a selected role’s saved permission/lock is enforced server-side; an unassigned ledger remains unrestricted. Sales Return and Purchase Return controls are stored for their workflows, which are not implemented yet; Stock Opening is enforced on mapped stock roles and affected product GLs.

- [x] **Integrated screen and navigation** — Add the GL Setup screen to Setup navigation. Display the nine roles with a GL picker and their entry controls; allow editing, saving, reload, and visible success/error feedback. Warn before navigating away from unsaved changes and follow Namo’s existing UI conventions.

- [ ] **Migration and checks** — Register the new table and ledger foreign key with database company-integrity enforcement, add audit logging, and test company isolation and control rules. Typecheck and build successfully. Do not apply migrations or seed against any production/shared database. Migration and audit/integrity wiring are complete; typecheck, build, and six focused unit tests pass. Database integration tests were skipped because no local test database is configured, so company-isolation integration verification remains open. No migration was applied.


## NFRS Reporting — SMEs

- [x] **Navigation and workspace foundation** — Add a new `NFRS Reporting` section, an `SMEs` subsection inside it, and a routed SME Reporting Workspace that shows the complete NFRS module surface for the selected company, branch, and fiscal year.

- [ ] **SME setup and account mapping** — Add statement templates, note numbering, tax/reporting preferences, and General Ledger-to-NFRS statement-line/note mappings with unmapped-account validation.

- [ ] **Core NFRS statements** — Generate the statement of financial position, profit or loss and other comprehensive income, trial balance, cash-flow statement, and statement of changes in equity from posted ledgers, opening balances, mappings, and posted NFRS adjustments.

- [ ] **NFRS adjustments and schedules** — Add controlled draft/post/reverse/audit workflows for PPE revaluation, investment property, deferred tax, deferred income, finance leases, employee benefits, and first-time adoption, with supporting schedules.

- [ ] **Notes and reconciliations** — Generate numbered SME notes for revenue, cash, receivables, inventory, PPE, investments, loans, payables, provisions, leases, related parties, and retained earnings, plus comparative and transition reconciliations.

- [ ] **Validation, import, and close** — Import the committed NFRS workbook as a golden reference, compare generated outputs, flag broken formulas/placeholders/unmapped accounts, validate balance-sheet/cash-flow/equity reconciliations, and support report finalization and period close.

- [x] **Core NFRS SME reports** — Under NFRS Reporting → SMEs, add functional Trial Balance, Profit & Loss, and Balance Sheet screens using the existing posted-ledger report engine, workbook-style grouped statement presentation, date filters, CSV export, and ledger-style account/group search. Defer setup screens and advanced NFRS schedules until the core reports are accepted.


## Year-End Profit and Loss Close

- [ ] **Preview and explicit close** — Ordinary report calculation and refresh remain read-only. From the Profit and Loss report, show a reviewable fiscal-year close preview for all active company branches, using the full fiscal-year opening balances and posted activity through the fiscal-year end date. Show the mapped Profit and Loss clearing ledger, branch results, and blocking errors before posting. Require explicit confirmation; post balanced branch Journal Vouchers dated on the fiscal-year end date that clear revenue/expense balances and transfer net profit to the mapped Profit and Loss ledger as a credit, or net loss as a debit. Do not substitute the separate retained-earnings mapping or silently fall back to another account.

- [ ] **Accounting safeguards and duplicate prevention** — Validate that the Profit and Loss Setup mapping is present, active, company-owned, an equity ledger, and allowed for journal posting. Create the close record, all closing vouchers, and fiscal-year closed state atomically. Prevent a duplicate close and block new normal postings, edits, and reversals in an actively closed fiscal year, even if the fiscal-year flag is changed outside the close workflow. Preserve close history and actor/timestamps.

- [ ] **Historical reporting and reasoned reopen** — Exclude active close-generated vouchers from Profit and Loss report calculations so the original year’s result remains visible after closing; retain all posted close vouchers in the ledger, trial balance, and balance sheet. Provide an explicit reopen action requiring a reason; reverse every linked close voucher through the existing journal reversal workflow and reopen the fiscal year atomically. After reopening, include the balanced close/reversal activity normally and allow a corrected re-close without duplicate active closes.

- [ ] **Safe delivery checks** — Add focused automated coverage for preview/close math, branch handling, invalid mappings, duplicate/closed-year rejection, atomic posting, reopen/reversal, and historical P&L visibility where supported. Typecheck and build successfully. Add migration source but do not apply it to a production/shared database; run DB integration checks only against a disposable local test database.

## Copy Master

- [x] **Copy setup masters from one company to another** — Setup → Copy Master. Choose a source and a target company and any of: Account Groups, Sub Groups, General Ledgers, Areas, Sub Areas, Agents, Product Groups, Sub Groups, Units, Stock Categories, Locations, Narrations. A preview lists what would be created, what the target already has and what conflicts, and writes nothing. The copy is create-only: codes are not copied (each new record gets the next code from the target company's own Code Numbering); a same-name record in the target is matched and never changed, and a differing one is reported as a conflict and skipped. What a chosen master needs (a ledger's groups and parent ledger) is carried along; Sub Area and Agent links are matched by name or left blank with a warning. Customer / vendor ledgers are not copied. One transaction, target company locked, actor and reason in the audit trail. Design and benchmark notes are in plan.md.
- [ ] **Copy Master follow-ups** — Products, billing terms, parties, GL Setup roles, number series and entry controls; picking individual records; copy with rename or code prefix; a user-access check once login exists (ERP-002); checking the screen in a browser (only a server-render test and the production build have been run).
