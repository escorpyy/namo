# NamoErp: login, approvals, tasks and reporting plan

Date: 28 December 2026. Status: proposal, nothing here is built yet.

## Why now
- There is no login (ERP-002). The server trusts the `userId` sent with each request.
- Roles are recorded but not enforced, and the audit trail can name the wrong person.
- Every new endpoint adds rework.

Do phase 1 **before the next feature**, and before real data goes in or a second person can reach the app.

## What the code shows today (main at b857454, docs not used)
- `User` has name and email but no password column.
- `GET /api/context` returns every company, and uses the first active user as the current user.
- `UserCompanyAccess` (role, company, branch) is stored and editable, but I found nowhere that uses it to allow or refuse a request.
- Users, access rows and permanent company deletion are reachable without a login check.
- The `sameCompany` guard skips its check when a request sends no `companyId`.
- Purchase orders already have Draft → Approved → Closed, and an `approvedBy` column.
- Backup & Recovery is a sidebar entry only; I found no screen or backup code.
- I found no task feature.

## Order of work
| Phase | What | Depends on |
|---|---|---|
| 1 | Login, roles, company and branch access | - |
| 2 | All-branch reports (one company) | 1 |
| 3 | Staff hierarchy and payment approval | 1 |
| 4 | Tasks and My Work | 1, 3 |
| 5 | Multi-year reports | 2 |
| 6 | All-company reports | 2, 5 |

## Phase 1: login and access
- [ ] Migration: password hash and session tables
- [ ] Replace the "first active user" in `/api/context`; return only permitted companies and branches
- [ ] Records fetched or changed by id are checked against their own company, even with no `companyId`
- [ ] Protect users, access rows, company trash and permanent delete (Admin only)
- [ ] Existing period lock password stays as a second check
- [ ] Login and logout, hashed passwords, server-side session in a secure cookie
- [ ] Every API route needs a session (except login and health)
- [ ] User comes from the session; ignore any `userId` from the browser
- [ ] Server-side roles: Viewer cannot change anything; only Admin manages users and companies
- [ ] Every request checked against the user's company and branch access
- [ ] Failed-login limit and a way to create the first admin
- [ ] Tests: requests without login, with the wrong role or wrong company are refused

Later: fine-grained screen permissions, password reset by email, two-factor login.

Also before going live: automatic backups with a tested restore.

## Phase 2: all-branch reports
- [ ] Branch picker: one, several or all (only branches the user may see)
- [ ] Trial balance, P&L, balance sheet, ledger, day book, ageing, cash
- [ ] Combined total, with optional column per branch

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
