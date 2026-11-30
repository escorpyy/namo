import { fmt, toMicro, ZERO } from "../../../shared/purchase-calculation";
import type { PurchasePreview } from "../../../shared/purchase-preview";
import type { ReactNode } from "react";
import { money } from "./Bits";

interface SavedDocTotals {
  basicAmount?: unknown;
  termAmount?: unknown;
  totalAmount?: unknown;
  terms?: { nature?: string; finalAmount?: unknown }[];
}

interface Props {
  preview: PurchasePreview;
  savedDoc?: SavedDocTotals | null;
  readOnly: boolean;
  hasLines: boolean;
  /** One centred line for the fixed footer of the bill entry screen; the explanation moves into a tooltip and only a problem is spelled out. */
  compact?: boolean;
  /** Show only basic, net terms and net amount in a purchase bill footer. */
  summaryOnly?: boolean;
  /** Purchase Bill display subtotal: item amounts plus the signed linewise terms. */
  basicAmountOverride?: string;
  /** Optional interactive control in place of the compact Net terms value. */
  termsAction?: ReactNode;
  /** compact strip: leave out "Net terms" (the company has no header terms and none are on the document) */
  hideTerms?: boolean;
  /** The totals as a small two-column table (label | amount) for a screen that is laid out in tables. */
  table?: boolean;
  /** what the document is called in the explanations ("bill" by default; "invoice" for a sales invoice) */
  noun?: string;
}

const safeMoney = (value: unknown) => money(value == null ? "0" : String(value)) || "0.00";
const signedMoney = (value: unknown) => {
  const text = value == null ? "0" : String(value);
  return text.startsWith("-") ? `− ${money(text.slice(1))}` : money(text);
};

export function PurchaseInvoiceTotals({ preview, savedDoc, readOnly, hasLines, compact, summaryOnly, basicAmountOverride, termsAction, hideTerms, table, noun = "bill" }: Props) {
  const showSaved = readOnly && !!savedDoc;
  let savedAdditions = "0.00";
  let savedDeductions = "0.00";
  let savedBreakdownMismatch = false;
  if (showSaved && savedDoc) {
    try {
      let additions = ZERO, deductions = ZERO;
      for (const term of savedDoc.terms ?? []) {
        const amount = toMicro(term.finalAmount == null ? "0" : String(term.finalAmount));
        if (term.nature === "DEDUCTIVE") deductions += amount;
        else additions += amount;
      }
      savedAdditions = fmt(additions, 2);
      savedDeductions = fmt(deductions, 2);
      savedBreakdownMismatch = additions - deductions !== toMicro(String(savedDoc.termAmount ?? "0"));
    } catch {
      // Keep the persisted document totals authoritative if a legacy record has malformed term detail.
    }
  }

  const entries = [
    { label: "Basic amount", value: summaryOnly && basicAmountOverride !== undefined ? money(basicAmountOverride) : showSaved ? safeMoney(savedDoc?.basicAmount) : money(preview.basicAmount) },
    { label: "Additions", value: showSaved ? savedAdditions : preview.additions === null ? "—" : money(preview.additions) },
    { label: "Deductions", value: showSaved ? savedDeductions : preview.deductions === null ? "—" : money(preview.deductions) },
    { label: "Net terms", value: showSaved ? signedMoney(savedDoc?.termAmount) : preview.termAmount === null ? "—" : signedMoney(preview.termAmount) },
    { label: "Net amount", value: showSaved ? signedMoney(savedDoc?.totalAmount) : preview.netAmount === null ? "—" : signedMoney(preview.netAmount), total: true },
  ];
  const calculationAlert = savedBreakdownMismatch || (!showSaved && preview.status === "error");

  const message = showSaved
    ? savedBreakdownMismatch ? `Saved term detail does not reconcile to the stored net-terms total. Review this ${noun} before relying on the breakdown.` : `Saved ${noun} totals · additions and deductions are itemized from the saved terms.`
    : !hasLines ? "Add invoice lines to begin the live calculation."
      : preview.status === "ready" ? `Live preview · follows the same calculation rules used when saving the ${noun}.`
        : preview.message ?? `Complete the ${noun} inputs to calculate totals.`;

  if (table) {
    const note = calculationAlert || (!showSaved && hasLines && preview.status !== "ready");
    return (
      <section aria-label="Purchase invoice totals" title={message} className="lg-card">
        <table className="xl-table table-fixed [&>tbody>tr:last-child>*]:border-b-0 [&_tr>:first-child]:border-l-0 [&_tr>:last-child]:border-r-0 [&_tbody_tr:hover]:bg-transparent">
          <colgroup><col /><col style={{ width: "150px" }} /></colgroup>
          <thead><tr><th colSpan={2} className="text-left">Totals</th></tr></thead>
          <tbody>
            {/* additions and deductions are one signed "Net terms" figure here; the itemised terms are in the terms table */}
            {entries.filter((entry) => entry.label !== "Additions" && entry.label !== "Deductions").map((entry) => (
              <tr key={entry.label} className={entry.total ? "bg-cobalt-50" : ""}>
                <th scope="row" className={`text-left text-[12px] ${entry.total ? "font-semibold text-ink" : "font-medium text-slate-600"}`}>{entry.label}</th>
                <td aria-live={entry.total ? "polite" : undefined} aria-atomic={entry.total ? true : undefined} title={entry.value}
                  className={`truncate text-right tabular-nums ${entry.total ? "text-[15px] font-semibold text-ink" : "font-medium text-slate-800"}`}>
                  <span key={entry.value} className={entry.total ? "lg-settle inline-block" : undefined}>{entry.value}</span>
                </td>
              </tr>
            ))}
            {note && <tr><td colSpan={2} role={calculationAlert ? "alert" : "status"} className={`text-left text-[12px] ${calculationAlert ? "bg-amber-50 text-amber-900" : "text-slate-600"}`}>{message}</td></tr>}
          </tbody>
        </table>
      </section>
    );
  }

  if (compact) {
    const compactEntries = (summaryOnly ? entries.filter((entry) => ["Basic amount", "Net terms", "Net amount"].includes(entry.label)) : entries).filter((entry) => !(hideTerms && entry.label === "Net terms"));
    return (
      <section aria-label="Purchase invoice totals" title={message} className="flex flex-wrap items-end gap-x-7 gap-y-2">
        {compactEntries.map((entry) => entry.label === "Net terms" && termsAction ? (
          <div key={entry.label} className="min-w-0">{termsAction}</div>
        ) : entry.total ? (
          <div key={entry.label} className="flex min-w-0 items-end gap-3 border-l border-white/15 pl-7">
            <div className="min-w-0">
              <div className="text-[12px] font-medium text-white/65">{entry.label}</div>
              <div key={entry.value} aria-live="polite" aria-atomic className="lg-settle truncate text-[26px] font-semibold leading-tight tabular-nums text-brass">{entry.value}</div>
            </div>
          </div>
        ) : (
          <div key={entry.label} className="min-w-0">
            <div className="text-[12px] font-medium text-white/65">{entry.label}</div>
            <div className="truncate text-[15px] font-semibold leading-tight tabular-nums text-white">{entry.value}</div>
          </div>
        ))}
        {(calculationAlert || (!showSaved && hasLines && preview.status !== "ready")) && (
          <span role={calculationAlert ? "alert" : "status"} className={`max-w-[34ch] truncate pb-0.5 text-[12px] ${calculationAlert ? "text-amber-300" : "text-white/60"}`}>{message}</span>
        )}
      </section>
    );
  }

  return (
    <section aria-label="Purchase invoice totals" className="sticky top-0 z-20 border border-slate-400 bg-white shadow-sm">
      <div className="grid grid-cols-2 divide-x divide-y divide-slate-200 sm:grid-cols-3 lg:grid-cols-5 lg:divide-y-0">
        {entries.map((entry) => (
          <div key={entry.label} className={`min-w-0 px-2.5 py-1.5 ${entry.total ? "col-span-2 bg-blue-50 sm:col-span-1" : ""}`}>
            <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-600">{entry.label}</div>
            <div aria-live={entry.total ? "polite" : undefined} aria-atomic={entry.total ? true : undefined} className={`truncate text-right font-semibold tabular-nums ${entry.total ? "text-base text-blue-950" : "text-sm text-slate-900"}`} title={entry.value}>{entry.value}</div>
          </div>
        ))}
      </div>
      <p role={calculationAlert ? "alert" : "status"} className={`border-t border-slate-200 px-2.5 py-1 text-[11px] ${calculationAlert ? "bg-amber-50 text-amber-900" : "text-slate-600"}`}>
        {message} {!showSaved && preview.status === "ready" && hasLines && "Net amount = basic amount + additions − deductions."}
      </p>
    </section>
  );
}
