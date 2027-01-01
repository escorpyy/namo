import type { BranchChoice } from "../../types";
import { useEffect, useMemo, useState, type MutableRefObject } from "react";
import { Printer } from "lucide-react";
import { cashFlowClassesApi, financialReportsApi, type CashFlowAccounts, type FinancialReportResult } from "../../api";
import CashFlowClasses from "../../components/reports/CashFlowClasses";
import { adToBs } from "../../lib/nepaliDate";
import { buildCashFlow, classResolver, withPrior, type ComparativeLine } from "../../lib/cashFlow";
import { signed } from "../../components/reports/HierarchicalStatement";
import type { StatusInfo } from "../../types";
import { useScreenRefresh } from "../../shell/useScreenRefresh";

// Statement of Cash Flows (indirect). Section lines are your own account group names; see src/lib/cashFlow.ts for how groups map to sections.
export default function CashFlowScreen(p: {
  /** Shown inside the Statement Designer: no page heading of its own. */
  embedded?: boolean;
  /** Small heading above the title; defaults to "NFRS for SMEs". */
  reportFamily?: string;
  companyName?: string; companyId: number; branchId: BranchChoice; fyCode: string; fyStart: string; fyEnd: string; calendar: "BS" | "AD";
  previousFy?: { code: string; startDate: string; endDate: string }; setStatus: (s: StatusInfo) => void; dirtyRef: MutableRefObject<boolean>;
}) {
  const branchId = p.branchId;
  const [from, setFrom] = useState(p.fyStart), [to, setTo] = useState(p.fyEnd);
  const [bs, setBs] = useState<FinancialReportResult | null>(null), [pl, setPl] = useState<FinancialReportResult | null>(null);
  const [priorReports, setPriorReports] = useState<[FinancialReportResult, FinancialReportResult] | null>(null);
  const [loading, setLoading] = useState(false), [error, setError] = useState("");
  const [accounts, setAccounts] = useState<CashFlowAccounts | null>(null), [showClasses, setShowClasses] = useState(false);
  const date = (ad: string) => (p.calendar === "BS" ? `${adToBs(ad) ?? ad} BS` : ad);

  const load = () => {
    if (!from || !to || from > to || from < p.fyStart || to > p.fyEnd) { setError(`Choose dates within fiscal year ${p.fyCode} (${p.fyStart} to ${p.fyEnd}).`); return; }
    setLoading(true); setError("");
    const q = { companyId: p.companyId, branchId, fiscalYear: p.fyCode, from, to };
    const run = (query: typeof q) => Promise.all([financialReportsApi.get("balance-sheet", query), financialReportsApi.get("profit-loss", query)]);
    // The comparative is the whole previous fiscal year, as on the other statements.
    const prior = p.previousFy ? run({ ...q, fiscalYear: p.previousFy.code, from: p.previousFy.startDate, to: p.previousFy.endDate }) : Promise.resolve(null);
    Promise.all([run(q), prior, cashFlowClassesApi.get(p.companyId)])
      .then(([[b, l], old, classes]) => { setAccounts(classes); setBs(b); setPl(l); setPriorReports(old); }).catch((e: Error) => setError(e.message)).finally(() => setLoading(false));
  };
  useEffect(() => { p.dirtyRef.current = false; load(); }, [p.companyId, branchId, p.fyCode]);
  useEffect(() => { p.setStatus({ mode: "view", count: bs?.rows.length ?? 0, shown: bs?.rows.length ?? 0, message: error || (loading ? "Running report…" : bs ? "Report ready" : "Choose a period"), kind: error ? "err" : "info", hints: ["Posted transactions only", "Indirect method", "Cash ledgers are those flagged Cash or bank"] }); }, [bs, loading, error]);

  const classOf = useMemo(() => (accounts ? classResolver(accounts) : undefined), [accounts]);
  const cf = useMemo(() => (bs && pl ? buildCashFlow(bs.rows, pl.rows, Number(bs.totals.currentResult), Number(pl.totals.currentResult), classOf) : null), [bs, pl, classOf]);
  const py = useMemo(() => (priorReports ? buildCashFlow(priorReports[0].rows, priorReports[1].rows, Number(priorReports[0].totals.currentResult), Number(priorReports[1].totals.currentResult), classOf) : null), [priorReports, classOf]);
  const noCash = !!bs && !bs.rows.some((r) => r.isCashOrBank && r.accountType === "ASSET");

  const money = (v: number | undefined) => (v === undefined ? "-" : signed(v));
  const Head = ({ children }: { children: string }) => <tr data-tone="g1" className="bg-slate-100 font-semibold uppercase tracking-wide text-slate-700"><td colSpan={3} className="border-t px-4 py-2">{children}</td></tr>;
  const Amounts = ({ v, prior }: { v: number; prior?: number }) => <><td className="px-3 py-1.5 text-right tabular-nums">{signed(v)}</td><td className="px-3 py-1.5 text-right tabular-nums">{money(prior)}</td></>;
  const Line = ({ l, level = 1 }: { l: { label: string; amount: number; prior?: number }; level?: number }) => <tr className="border-t hover:bg-blue-50"><td className="py-1.5 pr-3" style={{ paddingLeft: 16 + level * 20 }}>{l.label}</td><Amounts v={l.amount} prior={l.prior} /></tr>;
  const Lines = ({ lines }: { lines: ComparativeLine[] }) => <>{lines.map((l) => <Line key={l.label} l={py ? l : { label: l.label, amount: l.amount }} />)}</>;
  const Total = ({ label, v, prior, strong }: { label: string; v: number; prior?: number; strong?: boolean }) => <tr data-tone={strong ? "total" : "sub"} className={`border-t ${strong ? "border-t-2 bg-blue-100 font-bold" : "bg-slate-50 font-semibold"}`}><td className="px-4 py-1.5">{label}</td><Amounts v={v} prior={prior} /></tr>;
  const differs = (v: number | undefined) => Math.abs(v ?? 0) >= 0.005;

  const Root = p.embedded ? "div" : "main";
  useScreenRefresh(load);
  return <Root className="flex-1 min-w-0 flex flex-col bg-slate-50">
    <div className="border-b bg-white px-5 py-3 flex flex-wrap items-center gap-3">
      {!p.embedded && <div><div className="text-[11px] font-semibold uppercase tracking-wide text-blue-700">{p.reportFamily ?? "NFRS for SMEs"}</div><h1 className="text-lg font-semibold text-slate-800">Statement of Cash Flows</h1><p className="text-xs text-slate-500">{p.fyCode} · indirect method · lines follow your account groups and cash flow classes</p></div>}
      <div className="ml-auto flex flex-wrap items-center gap-2">
        
        <label className="text-xs text-slate-600">From <input className="input h-8 ml-1" type="date" value={from} min={p.fyStart} max={p.fyEnd} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="text-xs text-slate-600">To <input className="input h-8 ml-1" type="date" value={to} min={p.fyStart} max={p.fyEnd} onChange={(e) => setTo(e.target.value)} /></label>
        <button className="btn h-8" onClick={() => setShowClasses((v) => !v)}>{showClasses ? "Hide classes" : "Cash flow classes"}</button>
        {cf && <button className="btn h-8" onClick={() => { document.body.classList.add("printing-fs"); window.addEventListener("afterprint", () => document.body.classList.remove("printing-fs"), { once: true }); window.print(); }}><Printer size={14} /> Print</button>}
      </div>
    </div>
    {showClasses && <CashFlowClasses companyId={p.companyId} onChange={load} />}
    {error && <div className="mx-5 mt-3 rounded border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</div>}
    {noCash && <div className="mx-5 mt-3 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">No ledger is flagged Cash or bank, so cash and cash equivalents show as zero. Flag your cash and bank ledgers in the General Ledger master.</div>}
    <div className="p-5 overflow-auto"><div className="fs-print min-w-[720px] rounded border bg-white shadow-sm">
      <div className="border-b px-4 py-4 text-center">{p.companyName && <div className="text-base font-bold text-slate-900">{p.companyName}</div>}<div className="font-semibold text-slate-800">Statement of Cash Flows</div><div className="text-xs font-medium uppercase text-slate-600">For the period {date(from)} to {date(to)}</div><div className="text-xs text-slate-500">Figures in NPR · {p.fyCode}{p.previousFy ? ` compared with ${p.previousFy.code}` : ""}</div></div>
      {cf && <table className="rpt w-full text-sm"><thead><tr className="bg-slate-700 text-left text-xs text-white"><th className="px-4 py-2">Particulars</th><th className="px-3 py-2 text-right">{p.fyCode}</th><th className="px-3 py-2 text-right">{p.previousFy?.code ?? "Comparative"}</th></tr></thead><tbody>
        <Head>Cash flows from operating activities</Head>
        <Line l={{ label: differs(cf.profitBeforeTax - cf.profit) || differs(py ? py.profitBeforeTax - py.profit : 0) ? "Profit / (loss) before tax" : "Profit / (loss) for the period", amount: cf.profitBeforeTax, prior: py?.profitBeforeTax }} />
        <Lines lines={withPrior(cf.adjustments, py?.adjustments)} />
        <Total label="Operating profit before working capital changes" v={cf.beforeWorkingCapital} prior={py?.beforeWorkingCapital} />
        <Lines lines={withPrior(cf.workingCapital, py?.workingCapital)} />
        <Total label="Cash generated from operations" v={cf.generated} prior={py?.generated} />
        {(differs(cf.taxPaid) || differs(py?.taxPaid)) && <Line l={{ label: "Income tax paid (net of refunds)", amount: cf.taxPaid, prior: py?.taxPaid }} />}
        <Total label="Net cash from / (used in) operating activities" v={cf.operating} prior={py?.operating} />
        <Head>Cash flows from investing activities</Head>
        <Lines lines={withPrior(cf.investingLines, py?.investingLines)} />
        <Total label="Net cash from / (used in) investing activities" v={cf.investing} prior={py?.investing} />
        <Head>Cash flows from financing activities</Head>
        <Lines lines={withPrior(cf.financingLines, py?.financingLines)} />
        <Total label="Net cash from / (used in) financing activities" v={cf.financing} prior={py?.financing} />
        <Total label="Net increase / (decrease) in cash and cash equivalents" v={cf.netChange} prior={py?.netChange} strong />
        <Line l={{ label: "Cash and cash equivalents at the beginning of the period", amount: cf.openingCash, prior: py?.openingCash }} level={0} />
        <Total label="Cash and cash equivalents at the end of the period" v={cf.openingCash + cf.netChange} prior={py ? py.openingCash + py.netChange : undefined} strong />
        {(differs(cf.difference) || differs(py?.difference)) && <tr data-tone="warn" className="border-t bg-rose-50 text-rose-700"><td className="px-4 py-1.5">Difference to cash and bank ledgers (check classification)</td><Amounts v={cf.difference} prior={py?.difference} /></tr>}
      </tbody></table>}
      {loading && <div className="p-3 text-center text-xs text-slate-500">Loading…</div>}
      {cf && <div className="border-t px-4 py-4 text-xs text-slate-600"><div className="font-medium uppercase">The accompanying notes are an integral part of these financial statements.</div><div className="mt-8 grid grid-cols-3 gap-6 text-center">{["Accounts Head", "Director", "Chairperson"].map((t) => <div key={t}><div className="border-t border-slate-400 pt-1">{t}</div></div>)}</div><div className="mt-6 text-center"><div className="mx-auto w-64 border-t border-slate-400 pt-1">Auditor (Chartered Accountants / Registered Auditor)</div></div></div>}
    </div></div>
  </Root>;
}
