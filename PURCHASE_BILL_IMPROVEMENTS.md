# Purchase Bill — Improvements Tracker

> Raised by the owner on 2026-11-30. Status: `[ ]` open · `[~]` in progress · `[x]` done.
> File pointers come from commit `0918eda`. Check them again before you start work.

| # | Area | Item | Status |
|---|---|---|---|
| PB-01 | Layout | Show the header together with the lines grid; hide it once the header is complete (as now) | [ ] |
| PB-02 | Focus | Switching document tabs loses focus: go back to the last focused field, or to the start field | [ ] |
| PB-03 | Challan | Challan field shows the challan number only; picking it opens a dialog of challans still to be billed | [ ] |
| PB-04 | Numbering | Invoice Number: no "(next number)" placeholder; show the actual next number, read-only, when the series is auto | [ ] |
| PB-05 | Dates | Every date field: use a dot (`.`) separator, always visible while typing; remove the AD/BS footer | [ ] |
| PB-06 | Party | Vendor picker: no visible code, no customers, no extra field choices; list vendor parties and cash/bank parties only | [ ] |
| PB-07 | Lines | Add an HSN column to the lines grid | [ ] |
| PB-08 | Pickers | Remove the visible code from every picker; codes stay searchable only | [ ] |
| PB-09 | Terms | If there are no terms, hide the term fields in both the header and the lines | [ ] |
| PB-10 | Context | Purchase context ledger should open in a separate peek tab, like the calculator | [ ] |
| PB-11 | Shortcuts | Only Alt+Shift+H and Alt+Shift+S work; fix Alt+Shift+V / L / G / T | [ ] |
| PB-12 | Remarks | Shift+Enter adds a new line in Remarks; Enter moves on in the flow | [ ] |
| PB-13 | Flow | After Remarks, always open header terms (not in the flow today) | [ ] |
| PB-14 | Shortcuts | Add Ctrl+Shift+C = copy bill, Ctrl+Shift+Enter = post | [ ] |

---

## Details and where to change

### PB-01 Header with lines grid
- Show the header band above the lines grid while it is being filled. Once it is complete, collapse it into the strip as it does now (Alt+Shift+H still toggles it).
- `src/screens/purchase/PurchaseBillScreen.tsx`: `hdrOff`, `headerFlowPassed`, `headerDone`, `onFormKeyDown`.
- Done when: a new bill shows header and lines together; finishing the last header field collapses the header and puts the cursor on `L.0.p`.

### PB-02 Focus on tab switch
- Remember the focused element (or its `data-field`) for each tab. When the tab becomes active again, restore it; if there is none, use the first usable header field.
- `src/components/purchase/WorkspaceTabs.tsx`, `src/components/purchase/DocWorkspace.tsx`, `src/screens/purchase/PurchaseBillWorkspace.tsx` (Alt+, / Alt+. handlers). `GlobalCalculator` already has a `savedFocus`/`restoreFocus` pattern to reuse.
- Done when: switching away and back with Alt+, / Alt+. or a click lands on the same field.

### PB-03 Challan picker dialog
- The header field shows only the challan number. Enter or a click opens a dialog listing confirmed challans not yet billed (filtered to the vendor when one is set) with number, date, vendor, order no and pending qty. Picking one calls `pickChallan`.
- `PurchaseBillScreen.tsx`: `challans`, `challanOptions`, `pickChallan`, `loadChallan`.
- Done when: fully billed challans never appear, and the label shows the number only.

### PB-04 Invoice number display
- Auto series: show the real next number from the series preview, greyed and read-only. Never show the text "(next number)".
- `src/components/purchase/NumberField.tsx` (line ~73 placeholder), `src/components/purchase/BillPanels.tsx` (~87). The same text is in `AssessmentPanels.tsx` (~36); fix it there too for consistency.
- Note: the number is final only on save. If it differs on save (concurrent bill), show the saved one.

### PB-05 Date fields
- Format `YYYY.MM.DD`, with the dots inserted automatically while typing and always visible (mask). Remove the `AD …` / `BS …` hint under the field.
- `src/components/DateInput.tsx`: the `show` / mask builder (line ~30 uses `-`) and `other` (line ~38). Keep the stored value as AD `YYYY-MM-DD`; only the display changes.
- Applies to every screen that uses `DateInput`.

### PB-06 Vendor / party picker
- Options are vendor parties and cash/bank parties only (no customers). Show the name only. Remove the extra field choices (sub-ledger and agent unless they are needed).
- `src/components/purchase/HeadFields.tsx`: `useVendorOptions`, `VendorPicker`, `VendorFields`. Check what `lookups.vendors` returns on the server (lookups route).

### PB-07 HSN column
- Read-only HSN column in the lines grid, taken from the Product master's HSN/SAC field.
- `src/components/purchase/LinesGrid.tsx` (bill kind columns); include HSN in the product lookups.

### PB-08 Codes hidden in pickers
- Change `label: \`${code} — ${name}\`` to name only and keep `code` in the search text. Affects the products, locations, units, vendors, sub-ledgers and agents pickers.
- `LinesGrid.tsx` (~93–94, ~228), `HeadFields.tsx` (~19–20), and any `MasterReferencePicker` options built the same way.

### PB-09 Hide terms when none
- If the company has no productwise terms, hide the line Term Amount column. If it has no header terms, hide the header terms strip and button. Show them only when terms exist.
- `PurchaseBillScreen.tsx`, `TermsGrid.tsx`, `TermsDialog.tsx`, `LinesGrid.tsx`.

### PB-10 Ledger in a peek tab
- The vendor ledger in Purchase context should open as its own floating peek window, like `GlobalCalculator`, instead of replacing the right panel. It should keep focus save/restore and close with Esc.
- `PurchaseBillScreen.tsx`: `ledgerPeek`, `openLedgerPeek`, `closeLedgerPeek`; `src/components/purchase/VendorLedgerPeek.tsx`; `src/components/GlobalCalculator.tsx` (pattern).

### PB-11 Alt+Shift shortcuts broken
- The handler in `PurchaseBillScreen.tsx` (~347) defines G, V, L, T, S and H, but only H and S respond. Likely causes: another capture-phase listener (`useDocScreen.tsx` ~351, `DocWorkspace.tsx`, the global shortcuts in `src/lib/keyboardShortcuts.ts`) taking the key first, or browser/OS combos. Debug each key and add a test.
- The hint list (lines 36–46) must stay in line with what works.

### PB-12 Remarks keys
- Remarks becomes a textarea: Shift+Enter inserts a newline, Enter moves to the next step (PB-13).
- `src/components/purchase/BillTables.tsx` → `BillRemarksTable`; `HeadFields.tsx` `TextField` / `NarrationInput` with `narrationCompanyId`.

### PB-13 Remarks → header terms
- After Enter in Remarks, open the header terms dialog (`termsRef.current.open({ scope: "header" })`). On close, focus goes to Save.
- `PurchaseBillScreen.tsx` near `BillRemarksTable` (~597) and the form Enter flow.

### PB-14 New shortcuts
- Ctrl+Shift+C: copy the current bill into a new draft (reuse the reverse-and-copy / copy action).
- Ctrl+Shift+Enter: post (same confirm as the Post button).
- Add both to the screen key handler (`useDocScreen.tsx` ~351), the hints list and `ShortcutsOverlay`. Make sure Ctrl+Shift+C does not block normal copy inside inputs, or that it is clearly the bill action.

---

## Done log
| Date | Item | Commit | Note |
|---|---|---|---|
| | | | |
