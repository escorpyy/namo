# Debit and credit note research for Namo

## Findings

TallyPrime's purchase debit note workflow records the supplier, original invoice reference/date, returned item, quantity and rate, then posts the supplier-liability adjustment. Its sales credit note workflow likewise uses the return date, original invoice details, returned item and tax ledgers, with the buyer's debit-note reference when available. This is strong for traceable, inventory-backed returns.

QuickBooks Online treats a customer credit memo as a financial credit that reduces accounts receivable and can be applied to one or more open invoices; unapplied credits remain on the customer's account. It distinguishes that from a delayed credit and from an actual cash refund. Vendor credits similarly reduce bills; paid-bill refunds use a separate bank-deposit transaction linked to the vendor credit. Selecting an inventory item can return it to inventory, while defective goods may require an inventory adjustment.

For Namo, the best fit is to keep its existing stock return workflows intact and add dedicated financial-only Credit Note (customer) and Debit Note (supplier) records. Notes should post balanced journal entries, allow optional bill/invoice application without touching inventory, remain traceable and reversible, and never pretend that the note itself moved cash. Cash refunds remain separate Cash/Bank vouchers. Manual line accounts let a business include VAT or other components without hard-coding a jurisdiction-specific tax rate; this is less automated than Tally's tax-ledger calculation and must be described clearly.

## Pros and cons

- Tally strengths: original-invoice references, inventory return quantity/rate, tax ledger treatment and a compact voucher workflow. Trade-off: it is primarily an accounting-voucher model; user-configured voucher modes/features can add complexity.
- QuickBooks strengths: explicit open credit balance, clear manual or automatic invoice application, and distinct refund handling. Trade-off: credit memo, delayed credit, bank deposit and item/expense coding are separate concepts and may confuse users.
- Namo design strengths: retain its existing stock validation, posting controls, fiscal-period locks, tenant isolation and reversal/audit framework; use existing bill settlement infrastructure for optional applications. Trade-off: financial-only notes require users to choose the adjustment/tax ledger lines; they do not recalculate taxes from source invoices in this first pass.

## Sources

- TallyPrime, [Record Purchase Returns Using Debit Notes](https://help.tallysolutions.com/purchase-returns/)
- TallyPrime, [Record a Sales Return Using Credit Note Under GST](https://help.tallysolutions.com/sales-return-using-credit-note/)
- Intuit, [Create and apply credit memos or delayed credits in QuickBooks Online](https://quickbooks.intuit.com/learn-support/en-us/help-article/customer-refunds-credits/create-apply-credit-memos-delayed-credits-online/L5kne9EiI_US_en_US)
- Intuit, [Enter vendor credits and refunds in QuickBooks Online](https://quickbooks.intuit.com/learn-support/en-us/help-article/vendor-credits/enter-refund-vendor/L2y1KARni_US_en_US)
