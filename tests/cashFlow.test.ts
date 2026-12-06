import { describe, expect, it } from "vitest";
import { buildCashFlow, withPrior } from "../src/lib/cashFlow";

let id = 0;
const row = (accountType: string, gc: string, group: string, name: string, opening: number, closing: number, o: any = {}) =>
  ({ generalLedgerId: ++id, code: String(id), name, accountGroupId: Number(gc.slice(2)), accountGroupCode: gc, accountGroupName: group, accountType, accountSubGroupId: null, accountSubGroupCode: null, accountSubGroupName: null,
     isCashOrBank: !!o.cash, opening: String(opening), debit: String(o.dr ?? 0), credit: String(o.cr ?? 0), closing: String(closing), net: "0", closingDebit: "0", closingCredit: "0" }) as any;

describe("cash flow (indirect)", () => {
  it("reconciles to the movement of cash and bank", () => {
    // Opening: cash 1000 = capital 1000. In the year: sales 500 cash+200 on credit, expenses 300 cash (incl. depreciation 100 non-cash), buy equipment 400 cash,
    // borrow loan 600, owner draws 50, pay 0 to creditors but buy goods on credit 80 (stock).
    const bs = [
      row("ASSET", "AG01", "Current Assets", "Cash", 1000, 1000 + 500 - 200 - 400 + 600 - 50, { cash: true }),
      row("ASSET", "AG01", "Current Assets", "Trade Debtors", 0, 200),
      row("ASSET", "AG01", "Current Assets", "Stock", 0, 80),
      row("ASSET", "AG02", "Fixed Assets", "Equipment", 0, 300),
      row("LIABILITY", "AG03", "Current Liabilities", "Trade Creditors", 0, -80),
      row("LIABILITY", "AG04", "Non-current Liabilities", "Bank Loan", 0, -600),
      row("EQUITY", "AG05", "Capital", "Owner Capital", -1000, -1000 + 50),
    ];
    const pl = [row("REVENUE", "AG06", "Direct Income", "Sales", 0, -700, { cr: 700 }), row("EXPENSE", "AG07", "Indirect Expenses", "Rent", 0, 200, { dr: 200 }), row("EXPENSE", "AG07", "Indirect Expenses", "Depreciation", 0, 100, { dr: 100 })];
    const cf = buildCashFlow(bs, pl, 400, 400);
    expect(cf.profit).toBe(400);
    expect(cf.operating).toBe(400 + 100 - 200 - 80 + 80);
    expect(cf.investing).toBe(-400);
    expect(cf.financing).toBe(600 - 50);
    expect(cf.openingCash).toBe(1000);
    expect(cf.closingCash).toBe(1450);
    expect(Math.abs(cf.difference)).toBeLessThan(0.005);
  });

  it("takes depreciation off the fixed asset group even when an investment group has the earlier code", () => {
    const pl = [row("EXPENSE", "AG07", "Indirect Expenses", "Depreciation Expense", 0, 100, { dr: 100 })];
    const investment = row("ASSET", "AG01", "Non-current Assets", "Long-term Investments", 0, 250);
    const cash = row("ASSET", "AG00", "Current Assets", "Cash", 1000, 750, { cash: true });
    const equipment = (closing: number) => row("ASSET", "AG02", "Fixed Assets", "Equipment", 500, closing);
    const capital = row("EQUITY", "AG05", "Capital", "Owner Capital", -1500, -1500);
    const expected = [{ label: "Net (acquisition) / disposal of Non-current Assets", amount: -250 }];
    // Through an accumulated depreciation ledger, and written off the asset directly: nothing was bought or sold either way.
    for (const fixed of [[equipment(500), row("ASSET", "AG02", "Fixed Assets", "Accumulated Depreciation", 0, -100)], [equipment(400)]]) {
      const cf = buildCashFlow([cash, investment, ...fixed, capital], pl, -100, -100);
      expect(cf.investingLines).toEqual(expected);
      expect(Math.abs(cf.difference)).toBeLessThan(0.005);
    }
  });

  it("moves flagged interest and income out of operating without changing net cash", () => {
    const bs = [row("ASSET", "AG01", "Current Assets", "Cash", 1000, 970, { cash: true }), row("EQUITY", "AG05", "Capital", "Owner Capital", -1000, -1000)];
    const interest = row("EXPENSE", "AG07", "Indirect Expenses", "Bank Charges", 0, 50, { dr: 50 });
    const income = row("REVENUE", "AG06", "Other Income", "Interest Received", 0, -20, { cr: 20 });
    const flags: any = { [interest.generalLedgerId]: "INTEREST_PAID", [income.generalLedgerId]: "INVESTMENT_INCOME" };
    const cf = buildCashFlow(bs, [interest, income], -30, -30, (r) => flags[r.generalLedgerId]);
    expect([cf.operating, cf.investing, cf.financing, cf.netChange]).toEqual([0, 20, -50, -30]);
    expect(Math.abs(cf.difference)).toBeLessThan(0.005);
  });

  it("shows tax paid apart from working capital", () => {
    // Profit before tax 500 in cash, tax charged 100, of which 30 is still owed.
    const bs = [row("ASSET", "AG01", "Current Assets", "Cash", 1000, 1430, { cash: true }), row("LIABILITY", "AG03", "Current Liabilities", "Tax Payable", 0, -30), row("EQUITY", "AG05", "Capital", "Owner Capital", -1000, -1000)];
    const sales = row("REVENUE", "AG06", "Direct Income", "Sales", 0, -500, { cr: 500 });
    const tax = row("EXPENSE", "AG07", "Indirect Expenses", "Income Tax", 0, 100, { dr: 100 });
    const flagged = [bs[1].generalLedgerId, tax.generalLedgerId];
    const cf = buildCashFlow(bs, [sales, tax], 400, 400, (r) => (flagged.includes(r.generalLedgerId) ? "INCOME_TAX" : undefined));
    expect([cf.profitBeforeTax, cf.generated, cf.taxPaid, cf.operating]).toEqual([500, 500, -70, 430]);
    expect(Math.abs(cf.difference)).toBeLessThan(0.005);
  });

  it("shows the sale money in investing, not the gain in operating", () => {
    // Equipment with book value 300 sold for 350 cash (gain 50), then one of book value 300 sold for 260 (loss 40).
    for (const [proceeds, gain] of [[350, 50], [260, -40]]) {
      const bs = [row("ASSET", "AG00", "Current Assets", "Cash", 1000, 1000 + proceeds, { cash: true }), row("ASSET", "AG02", "Fixed Assets", "Equipment", 300, 0), row("EQUITY", "AG05", "Capital", "Owner Capital", -1300, -1300)];
      const result = row(gain > 0 ? "REVENUE" : "EXPENSE", "AG06", "Other", "Asset Sale", 0, -gain, gain > 0 ? { cr: gain } : { dr: -gain });
      const cf = buildCashFlow(bs, [result], gain, gain, (r) => (r.generalLedgerId === result.generalLedgerId ? "ASSET_SALE" : undefined));
      expect([cf.operating, cf.investing]).toEqual([0, proceeds]);
      expect(Math.abs(cf.difference)).toBeLessThan(0.005);
    }
  });

  it("puts both years side by side, with nil where a line is missing", () => {
    expect(withPrior([{ label: "A", amount: 1 }, { label: "B", amount: 2 }], [{ label: "B", amount: 3 }, { label: "C", amount: 4 }]))
      .toEqual([{ label: "A", amount: 1, prior: 0 }, { label: "B", amount: 2, prior: 3 }, { label: "C", amount: 0, prior: 4 }]);
  });
});
