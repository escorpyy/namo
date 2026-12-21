# Stock Movement Report: design decision

Date: 2026-12-21. Screen: Inventory Reports > Stock Movement (`inv-stock-movement`, palette `rsm`).

## What was asked

A Stock Movement report, chosen after looking at Tally and QuickBooks: take the pros, fix the cons, pick the best for namo.

## What namo already has

- Stock Ledger: every movement, with running balance and click-through to the document.
- Stock Summary: one line per product with opening, in, out, closing. It says **how much** moved, not **why**.
- Both are one screen (`StockLedgerScreen`) on one dataset (`GET /api/stock/ledger`), and both foot to Stock Valuation.

So the gap is the "why": of what went in, how much was bought, returned by a customer, transferred or found at a count; of what went out, how much was sold, returned to a supplier, issued, consumed or written off.

## What the two products do

Read from each vendor's own help pages. Where a page did not say something, it is marked "not stated".

| | Tally Prime | QuickBooks |
|---|---|---|
| Report | Movement Analysis: Stock Item, Stock Group, Stock Category, Group, Ledger and Stock Transfer views | No movement report. Closest: Inventory Valuation Detail (transactions per item, with their effect on quantity, value and cost) and Inventory Valuation Summary (quantity, value, average cost) |
| Splits movement by kind | Inward (purchases) and outward (sales) only. Production, consumption and godown transfers sit in a separate Stock Transfer Analysis | No. One list of transactions per item |
| By party | Yes. Ledger Analysis shows quantity and rate bought from or sold to one party | Not stated |
| Drill down | Group or party → item → voucher. Can show additional cost (freight) in an effective rate | Click a transaction |
| Closing balance | Not on the page; the summary report has it | Yes, running quantity and value |
| Period or monthly view | Not stated on the page | Report period only |
| Scope | Only inventory transactions that are integrated with accounts, such as sales and purchases | Items only; transactions to the inventory account without an item show on the Balance Sheet but not here |

## Pros and cons

**Tally.** Pro: the right idea, movement by kind of inward and outward, and by party, with a path down to the voucher. Con: it covers purchases and sales only, so goods that moved by a transfer, a count, an issue or a return are in another report or nowhere; there is no closing figure, so the reader cannot check that it adds up; the view is fixed (item, group, category, party), not one screen you filter and group yourself.

**QuickBooks.** Pro: opening, each transaction and closing, one footing report, quantity and value together. Con: it is a list, not an analysis. To learn how much was sold against how much was adjusted you add up the lines yourself. Little grouping.

## Decision

**One screen, the Stock Ledger engine in a "movement" mode.** Rows are products under their product group; columns are

`Opening qty | Purchases | Purchase returns | Sales | Sales returns | Transfers | Adjustments | Physical count | Issues and consumption | Finished goods | Closing qty`

1. **Every kind of movement, not only purchases and sales** (fixes Tally's gap). A column shows only if something of that kind happened in the period.
2. **It foots** (QuickBooks's strength, missing in Tally): opening + all kinds = closing, in quantity. Tests check it.
3. **Each cell is the net quantity of that kind**, signed (out is negative). A reversal counts with its document: a reversed purchase bill reduces Purchases. A purchase return is its own kind, as is a sales return. Total in and Total out are available as hidden columns for the gross view.
4. **By party, as Tally's Ledger Analysis**: group by Party, then Product. All other groupings work too: month, location, batch, document type, stock category.
5. **Drill down**: untick "Totals only" to see the lines under a product and click one to open its document, as in the Stock Ledger.
6. **Quantity or quantity and value**, same switch as the Stock Ledger. The value columns are opening, value in, value out and closing, by the Stock Valuation rules. Value is **not** split by kind: under the periodic method a product's value belongs to the whole product, and a per-kind value would not foot.
7. **Same controls as the other reports**: period menu, filter, group by (two levels), columns (show, hide, reorder), saved setups, search, CSV export.

## What this avoids

- **No schema change, no new endpoint.** It reads `GET /api/stock/ledger`, so the closing figures agree with Stock Summary and Stock Valuation by construction.
- **No second copy of the costing rules.**

## Limits (same as the Stock Ledger)

- A period with more than 20,000 movements is refused; choose a shorter one.
- Value opening and closing show a dash when lines are split by location or batch, and when a filter hides a line between two shown ones. The kinds still add up in that case.
- Effective rate with freight (Tally's) is not in this version. The Stock Ledger already shows the receipt cost with landed cost.
- A kind with no documents behind it yet shows under Other. Add the document label to `KIND_OF_DOCUMENT` in `src/lib/stockLedger.ts` when a new stock document type is built.
