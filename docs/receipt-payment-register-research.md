# Receipt / Payment Register research and design

## Verified product patterns

- **TallyPrime:** Its Receipts and Payments report consolidates cash and bank transactions for a period, starts with opening cash/bank balances, ends with closing balances, and drills from group summary to ledger monthly summary, ledger vouchers, and the voucher screen. Tally also provides separate Receipt Register and Payment Register views with month selection, comparison columns, columnar/extract views, and exception reports for cancelled/post-dated vouchers.
  Sources: [Receipts and Payments report](https://help.tallysolutions.com/view-receipt-and-payment-reports/), [Receipt transactions and Receipt Register](https://help.tallysolutions.com/record-receipt-transactions/).
- **QuickBooks Online:** The official Cash Receipts Journal recipe uses a transaction-detail report with type, date, number, memo, cleared flag, split, and amount; it can be totaled by customer, account, or month and filtered to deposits, sales receipts, invoices, and payments. The design implication is a filterable transaction register with grouped totals and clear handling of split/multi-line entries.
  Source: [Create a Cash Receipts Journal report](https://quickbooks.intuit.com/learn-support/en-us/help-article/customize-reports/create-cash-receipts-journal-report/L7RBPOBI3_US_en_US).
- **Odoo:** Payments can be incoming or outgoing, linked to an invoice/bill or standalone, and carry journal, payment method, memo, reference, and reconciliation state. Odoo’s cash register calculates total money in, total money out, and the resulting balance. It supports cash, checks, and transfer methods and keeps payment records separate from later bank reconciliation.
  Sources: [Payments](https://www.odoo.com/documentation/20.0/applications/finance/accounting/payments.html), [Cash register](https://www.odoo.com/documentation/15.0/applications/finance/accounting/bank/cash_register.html).
- **ERPNext:** Payment Entry supports Receive, Pay, and Internal Transfer, references one or more invoices/bills, partial allocation, advances, payment mode, bank/cash account, reference number/date, currency, and deductions. Its Payment Ledger explains invoice-to-payment allocation separately from the General Ledger and supports reconciliation without reposting the bank movement.
  Sources: [Payment Entry](https://docs.frappe.io/erpnext/payment-entry), [Payment Ledger](https://docs.frappe.io/erpnext/payment_ledger).

## Namo implementation decision

Namo already has Cash / Bank Voucher as the source transaction and already stores receipt as a credit on counterpart lines and payment as a debit. The new register therefore stays read-only and voucher-level: it does not duplicate postings or create a second ledger. It provides Receipts only, Payments only, or a combined view; date, cash/bank ledger, particular ledger, sub-ledger, instrument, status, and text filters; all-filtered receipt/payment totals; pagination; CSV export; and click-through to the existing Cash / Bank Voucher workspace. Draft, posted, and reversed states are retained, with Posted as the default.

This combines Tally’s receipt/payment separation and drill-down, QuickBooks’ transaction-detail filters and totals, Odoo’s instrument/reference and cash-in/cash-out treatment, and ERPNext’s emphasis on traceability to the source payment entry and allocations.
