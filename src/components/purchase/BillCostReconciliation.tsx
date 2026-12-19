import { useEffect, useMemo, useState } from "react";
import { ExternalLink, RefreshCw } from "lucide-react";
import { importAssessmentApi, type PDoc } from "../../api";
import { money } from "./Bits";

type Assessment = { id: number; assessmentNumber: string; assessmentDate: string; state: string; assessedNet: string; totalLandedValue: string };

/** A read-only reconciliation of existing cost links; all amounts are sourced from persisted bill/assessment results. */
export function BillCostReconciliation({ doc, onOpenBill, onOpenAssessment }: {
  doc: PDoc;
  onOpenBill?: (id: number) => void;
  onOpenAssessment?: (id: number) => void;
}) {
  const [assessments, setAssessments] = useState<Assessment[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const isGoodsBill = String(doc.purchaseType ?? "").startsWith("GOODS_PURCHASE_") && !doc.mainBillId;
  useEffect(() => {
    if (!isGoodsBill) { setAssessments([]); return; }
    let live = true;
    setLoading(true); setError("");
    importAssessmentApi.list({ companyId: doc.companyId, branchId: doc.branchId, fiscalYear: String(doc.fiscalYear ?? ""), search: String(doc.invoiceNumber ?? "") })
      .then((result) => { if (live) setAssessments((result.rows as Assessment[]).filter((a: any) => Number(a.importBillId) === doc.id)); })
      .catch((e: Error) => { if (live) setError(e.message); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [doc.id, doc.companyId, doc.branchId, doc.fiscalYear, doc.invoiceNumber, isGoodsBill]);

  const sources = (doc.importCostSources ?? []) as any[];
  const additions = (doc.additionalBills ?? []) as any[];
  const lines = (doc.lines ?? []).filter((line: any) => line.landedAmount != null || line.landedRate != null);
  const currentAssessment = useMemo(() => assessments.filter((a) => a.state === "APPLIED")
    .sort((a, b) => b.assessmentDate.localeCompare(a.assessmentDate) || b.id - a.id)[0], [assessments]);
  if (!isGoodsBill) return null;

  return (
    <section aria-label="Linked cost reconciliation" className="border-t border-slate-200 px-2 py-2">
      <h3 className="mb-2 text-[12px] font-semibold text-ink">Landed-cost reconciliation</h3>
      {doc.importCostTarget && <p className="mb-2 text-[11.5px] text-slate-600">This bill is a service-cost source for goods bill {String(doc.importCostTarget.invoiceNumber)}.</p>}

      <div className="mb-2 rounded-md bg-slate-50 px-2 py-1.5 text-[11.5px]">
        <div className="flex justify-between gap-2"><span className="text-slate-600">Linked service invoices</span><b>{sources.length}</b></div>
        {sources.length ? <ul className="mt-1 space-y-1">
          {sources.map((source) => <li key={source.id} className="flex items-center justify-between gap-2">
            <button type="button" className="truncate text-left text-cobalt-800 underline decoration-dotted" onClick={() => onOpenBill?.(Number(source.id))} disabled={!onOpenBill}>
              {source.invoiceNumber} · {source.vendorName}
            </button>
            <span className="shrink-0 tabular-nums">{money(source.basicAmount)}</span>
            <span className={source.includedInCIF ? "text-emerald-700" : "text-slate-500"}>{source.includedInCIF ? "Included" : String(source.state).toLowerCase()}</span>
          </li>)}
        </ul> : <p className="mt-1 text-slate-500">No service invoices linked.</p>}
      </div>

      <div className="mb-2 rounded-md bg-slate-50 px-2 py-1.5 text-[11.5px]">
        <div className="flex justify-between gap-2"><span className="text-slate-600">Additional-bill history</span><b>{additions.length}</b></div>
        {additions.length ? <ul className="mt-1 space-y-1">{additions.map((bill) => <li key={bill.id} className="flex justify-between gap-2">
          <button type="button" className="truncate text-left text-cobalt-800 underline decoration-dotted" onClick={() => onOpenBill?.(Number(bill.id))} disabled={!onOpenBill}>
            {bill.invoiceNumber} · {String(bill.state).toLowerCase()}
          </button><span className="shrink-0 tabular-nums">{money(bill.totalAmount)}</span>
        </li>)}</ul> : <p className="mt-1 text-slate-500">No additional bills.</p>}
      </div>

      <div className="mb-2 rounded-md bg-slate-50 px-2 py-1.5 text-[11.5px]">
        <div className="flex items-center justify-between gap-2"><span className="text-slate-600">Cost assessments</span><span className="flex items-center gap-1">
          {loading && <RefreshCw size={12} className="animate-spin" aria-label="Loading assessments" />}{assessments.length}
        </span></div>
        {error ? <p role="status" className="mt-1 text-rose-700">Assessments could not be loaded: {error}</p>
          : assessments.length ? <ul className="mt-1 space-y-1">{assessments.map((assessment) => <li key={assessment.id} className="flex items-center justify-between gap-2">
            <button type="button" className="flex min-w-0 items-center gap-1 truncate text-left text-cobalt-800 underline decoration-dotted" disabled={!onOpenAssessment} onClick={() => onOpenAssessment?.(assessment.id)}>
              {assessment.assessmentNumber}<ExternalLink size={11} className="shrink-0" />
            </button>
            <span className="shrink-0">{assessment.state.toLowerCase()}</span><span className="shrink-0 tabular-nums">Net {money(assessment.assessedNet)}</span>
          </li>)}</ul>
          : <p className="mt-1 text-slate-500">{loading ? "Loading assessments…" : "No cost assessments."}</p>}
        {currentAssessment && <p className="mt-1 border-t border-slate-200 pt-1 text-slate-600">Latest applied assessment total landed value: <b className="tabular-nums">{money(currentAssessment.totalLandedValue)}</b></p>}
      </div>

      <div className="rounded-md border border-slate-200 px-2 py-1.5 text-[11.5px]">
        <div className="mb-1 flex justify-between gap-2"><span className="font-semibold text-ink">Stored landed values by line</span><span className="text-slate-500">bill calculation</span></div>
        {lines.length ? <ul className="space-y-1">{lines.map((line: any) => <li key={line.id} className="flex justify-between gap-2">
          <span className="min-w-0 truncate">{line.lineNumber}. {line.productCode} · {line.description}</span>
          <span className="shrink-0 tabular-nums">{line.landedRate == null ? "—" : `${money(line.landedRate)} / ${line.unitCode ?? "unit"}`}</span>
        </li>)}</ul> : <p className="text-slate-500">Landed line values are not available on this bill.</p>}
      </div>
      <p className="mt-1.5 text-[10.5px] leading-snug text-slate-500">Bill net cost and landed cost are separate. Assessment totals may be cumulative; do not add assessment totals together.</p>
    </section>
  );
}
