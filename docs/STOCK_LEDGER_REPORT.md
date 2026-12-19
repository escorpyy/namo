# Stock Ledger Report: design decision

Date: 2026-12-19. Screen: Inventory Reports > Stock Ledger (`inv-stock-ledger`).

## What was asked

A Stock Ledger Report that can show quantity only ("non value") or quantity with value. It takes the Purchase Register as its model: date filter, group by, order by, filter by, and links into the source documents. The choice of design is made after comparing Tally, QuickBooks, Odoo and ERPNext.

## What namo already has

- `StockMovement`: one row per quantity in (qty > 0) or out (qty < 0), by product, location, batch, with `sourceType` / `sourceId` / `sourceLineId`. It is append-only; reversals add the opposite row.
- `stockValuation()`: closing value per product as on a date, by the product's own method (FIFO, weighted average, standard cost). It is the **periodic** method. Sales carry no cost; value is worked out for a date. Closing value feeds COGS = opening + purchases + direct costs - closing.
- Stock Valuation screen (closing value per product). Purchase Register screen (period, filter, group by, columns, saved setups, search, CSV export, click a row to open the bill).
- No stock ledger screen and no stored cost on a movement.

## What the four products do

Read from each vendor's own help pages. Where a page did not say something, it is marked "not stated".

| | Tally Prime | ERPNext | Odoo | QuickBooks |
|---|---|---|---|---|
| Report | Stock Item Movement Analysis, plus Stock Item vouchers | Stock Ledger report | Moves History | Inventory Valuation Detail (+ Summary) |
| Quantity vs value | Quantity by default in drill-down; values and rates in the summary; effective rate includes extra costs such as freight | One report, both together: incoming rate, valuation rate, balance qty, balance value | Quantity movements only; the page does not mention valuation (valuation is a separate dashboard) | One report: how each transaction changes quantity, value and cost |
| Filters / grouping | Item, group, category, ledger views; alternate views by group, ledger and transfer | Item, warehouse and others (full filter list not read; the page was cut off) | Filter by status, incoming, outgoing, internal, manufacturing, date. Group by product, status, date (year to day), transfer, source location, category, batch transfer. Saved searches can be shared | Period and grouping at the top; Customize for columns |
| Drill to source | Yes, to the voucher | Yes, voucher number is a link | Not stated | Not stated |
| Valuation method | Per item | Per item (the page says the rate depends on the chosen method) | Not stated on that page | Not stated on that page |
| Cost stored per movement | Computed in the report | Yes, valuation rate and stock value are stored per ledger row (needs reposting when back-dated entries arrive) | Valuation is kept as separate layers | Computed |

## Pros and cons

**Tally.** Pro: the best period summary (opening, inward, outward, closing) and very good drill-down; effective rate with landed cost matches namo's landed cost idea. Con: the movement analysis is not one flat, filterable table; filtering and grouping are limited to the views it ships.

**ERPNext.** Pro: the cleanest columns (in rate, valuation rate, balance qty, balance value, clickable voucher). Con: it works because a cost is stored on every movement at posting time. namo is periodic and stores none, so copying this means a schema change and a reposting job for every back-dated bill, and it changes the accounting model, which is a separate decision.

**Odoo.** Pro: the best filter, group-by and saved-search experience, and it keeps quantity and valuation apart. Con: the movements report has no value at all, so it covers only half of what was asked.

**QuickBooks.** Pro: simple, one report, quantity and value together. Con: little filtering and grouping; the pages read did not describe the valuation method.

## Decision

Build **one report, computed when it is opened, with a Quantity / Quantity and value switch**.

1. **Rows and balances computed on read; no schema change.** The report replays `StockMovement` per product. This keeps namo's periodic model intact and needs no reposting job (the ERPNext cost).
2. **Value uses the same rules as Stock Valuation**, so the closing figure of this report equals the Stock Valuation screen for the same date. The value after each movement is the Stock Valuation result for the movements up to that point. A movement's value is the change in that balance value. Opening + in - out = closing always foots.
3. **Receipt cost stays visible.** A receipt row also shows its own cost (bill or challan rate with landed cost), as ERPNext shows incoming rate. With weighted average this can differ from the change in balance value, because namo's average is over all receipts to the date, not a moving average. The screen says so in a footnote.
4. **Screen pattern from the Purchase Register (which is the Odoo experience).** Period menu, Filter, Group by (two levels, totals only), Columns (show, hide, reorder), saved Setups, search, CSV export, click a row to open the source document.
5. **Tally's summary on top.** Opening, inward, outward and closing for the filtered selection.
6. **Quantity only is the cheap path.** With the switch on Quantity, no cost is looked up.

Not in this first version: stored valuation per movement, serial numbers, a per-location valuation (value is per product in a branch, as in Stock Valuation), and a movement-level cost for sales (periodic method).

## Integrations from this screen

- Click a row to open the source: purchase bill, purchase challan, sales invoice, sales challan, return, or stock entry.
- Stock Valuation: the closing value agrees by construction; a test checks it.
- Opening stock rows are shown (source "Opening stock") and have no document to open.

## Opening and closing of a group

Group headers, "totals only" rows and the grand total show **In** and **Out** as the sum of their lines, and **Opening** and **Closing** from the ledger's own running balances: the stock before the group's first line and after its last. So September, grouped by month, opens with what August closed with, and a document-type or party group shows the stock that really stood before and after its lines.

- Quantity is read per location + batch; value per product (value has no location of its own), so value opening and closing show a dash when lines are split by location or batch.
- When a filter hides a line between two shown ones, opening + in - out would not equal closing; the group then shows a dash for opening and closing (never a wrong figure).
- With no filter, opening + in - out = closing, in quantity and in value (tests check it).
