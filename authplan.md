# NamoErp: login, approvals, tasks and reporting plan

Updated 31 December 2026, checked against the code (type check passes, 1,426 tests pass).
Phase 1 is built except the items under "Next". Phase 2 is partly built; phases 3-6 are not started.

## How access works now
| Who | Can do |
|---|---|
| Owner | Everything, including user accounts and creating, restoring or erasing companies |
| Admin | Data entry in their company, plus its user access and period lock |
| Accountant | View and enter data in their company |
| Viewer | View only |

- Login uses Better Auth. `.env` needs `BETTER_AUTH_SECRET` and `BETTER_AUTH_URL`.
- First owner or forgotten password: `pnpm auth:set-password <email>`.
- The rules are in `server/access.ts`. A new route that takes a branch document's id must be added to `RECORDS` there.

## Next: finish phase 1
- [x] A one-branch user is refused company-wide lists and reports (filtering them instead comes with phase 2)
- [x] Undoing an advance adjustment checks the branch
- [x] Open bills and advances show a one-branch user that branch only
- [ ] Test that every route taking a record id refuses another company's and another branch's record
- [ ] Click through login, password change, and a Viewer and a one-branch user in the browser

## Before going live
- [ ] HTTPS, with `BETTER_AUTH_URL` set to the real address
- [ ] A new secret that has never been shared, and only the intended people marked as owner
- [ ] Automatic backups with a tested restore

## Order of work
| Phase | What | Depends on |
|---|---|---|
| 1 | Login, roles, company and branch access | - |
| 2 | All-branch reports (one company) | 1 |
| 3 | Staff hierarchy and payment approval | 1 |
| 4 | Tasks and My Work | 1, 3 |
| 5 | Multi-year reports | 2 |
| 6 | All-company reports | 2, 5 |

## Phase 1: done
- [x] Login, logout, hashed passwords, server-side sessions, failed-login limit
- [x] Every API route needs a session (except login and health); the user comes from the session
- [x] Owner and per-company roles enforced on the server
- [x] Company access checked on every request; records opened by id are branch-checked for the main documents
- [x] First-owner command and password screen

Later: fine-grained screen permissions, password reset by email, two-factor login.

## Phase 2: all-branch reports
- [x] Trial balance, P&L, balance sheet: this branch or all branches, combined total
- [x] Ageing and outstanding: all branches or this branch
- [x] "All branches" chosen in the header (no per-screen checkboxes); registers and VAT included
- [x] All branches for stock ledger, summary, movement, valuation, aging, slow/fast and adjustments
- [x] All branches for BOM actual, cheque registers, fixed asset and tax registers
- [ ] Bank reconciliation stays per branch; the audit trail has no screen yet
- [ ] "All FY" and "All companies" in the header
- [x] Ledger and day book: this branch or all branches
- [x] Cash reports, cash flow, changes in equity and statement-template reports: this branch or all branches
- [ ] Choose several branches; column per branch

## Phase 3: hierarchy and approval
- [ ] Custom levels (e.g. Staff, Supervisor, Manager, Director) and "reports to"
- [ ] Permissions per level and module: view, create, edit, approve, cancel (replaces fixed roles)
- [ ] Rules by document type, amount and branch
- [ ] Flow: Draft → Submitted → Approved → Posted, or sent back with a reason
- [ ] Nothing posts before final approval; no self-approval; edits need approval again
- [ ] Delegation during leave
- [ ] Reuse and extend the purchase order approval instead of adding a second one
- [ ] Payment vouchers first; then purchases, sales and journals

## Phase 4: tasks
- [ ] Title, assignee, due date, priority, notes, optional link to cheque, voucher, bill or party
- [ ] To do → In progress → Done, plus Blocked and Cancelled
- [ ] My Work: my tasks, waiting for my approval, assigned by me
- [ ] Automatic tasks (cheque due, cheque bounced)
- [ ] In-app count first; email or WhatsApp later

## Phase 5: multi-year reports
- [ ] Years side by side
- [ ] A ledger across years takes only the first year's opening balance

## Phase 6: all-company reports
- [ ] Map each company's ledgers to common groups
- [ ] Check fiscal years and accounting settings are compatible
- [ ] Side-by-side "combined" summary first
- [ ] Call it "consolidated" only after inter-company sales and balances are removed

## Decisions needed
1. Will separate businesses share one installation, or only your own companies?
2. Approval before posting for every document, or money going out first (recommended)?
3. What are the staff levels and approval amount limits?
4. Will users connect over the internet or only the office network?
