import { useCallback, useEffect, useState } from "react";
import { Plus, Undo2 } from "lucide-react";
import { returnsApi, type ReturnNoteDoc, type ReturnRow } from "../../api";
import { DateInput } from "../../components/DateInput";
import { Pill, money } from "../../components/purchase/Bits";
import { useDialog } from "../../components/Dialog";
import { useOpenRequest } from "../../lib/openRequest";
import { defaultDate } from "../../lib/purchaseForm";
import NewReturnForm from "./NewReturnForm";
import { returnWords, shownDate, type ReturnsProps } from "./returnCommon";

type View = { page: "list" } | { page: "new"; invoiceId?: number } | { page: "note"; doc: ReturnNoteDoc };

// Sales Return / Purchase Return: the returns of the year, one return opened, or a new one being entered.
export default function ReturnsScreen(p: ReturnsProps) {
  const w = returnWords(p.kind);
  const dlg = useDialog();
  const [view, setView] = useState<View>(p.fromInvoice ? { page: "new", invoiceId: p.fromInvoice.id } : { page: "list" });
  const [rows, setRows] = useState<ReturnRow[]>([]);
  const [search, setSearch] = useState("");
  const { setStatus } = p;
  const say = useCallback((message: string, kind: "info" | "ok" | "err" = "info") =>
    setStatus({ mode: "view", count: rows.length, shown: rows.length, message, kind, hints: [] }), [setStatus, rows.length]);

  const load = useCallback(async () => {
    try { setRows(await returnsApi.list({ companyId: p.companyId, branchId: p.branchId, fiscalYear: p.fyCode, kind: p.kind, search: search.trim() || undefined })); }
    catch (e) { void dlg.error((e as Error).message); }
  }, [p.companyId, p.branchId, p.fyCode, p.kind, search, dlg]);
  useEffect(() => { const t = setTimeout(() => void load(), search ? 250 : 0); return () => clearTimeout(t); }, [load, search]);
  useEffect(() => {
    if (view.page === "list") say(`${w.title}: open one, or start a new return.`);
    else if (view.page === "note") say(`${view.doc.noteNumber}: a posted return cannot be edited, only reversed.`);
  }, [view, say, w.title]);

  const openNote = useCallback(async (id: number) => {
    try { setView({ page: "note", doc: await returnsApi.get(id, p.companyId) }); }
    catch (e) { void dlg.error((e as Error).message); }
  }, [p.companyId, dlg]);
  useOpenRequest(p.openRequest, (id) => void openNote(id));

  const leaveForm = async () => {
    if (p.dirtyRef.current && !(await dlg.confirm("This return is not posted. Discard it?", { confirmLabel: "Discard", variant: "danger" }))) return;
    p.dirtyRef.current = false;
    setView({ page: "list" });
  };

  return (
    <div className="flex-1 min-w-0 overflow-auto p-4">
      <div className="mx-auto max-w-5xl">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="mr-auto flex items-center gap-2 text-[16px] font-semibold text-slate-800"><Undo2 size={18} /> {w.title}</h1>
          {view.page === "list"
            ? <button type="button" className="btn btn-primary" onClick={() => setView({ page: "new" })}><Plus size={14} /> New return</button>
            : <button type="button" className="btn" onClick={() => (view.page === "new" ? void leaveForm() : setView({ page: "list" }))}>Back to list</button>}
        </div>

        {view.page === "list" && (
          <>
            <input className="fld mt-3 w-full max-w-sm" placeholder={`Search number, ${w.party.toLowerCase()} or ${w.bill}…`} aria-label="Search returns" value={search} onChange={(e) => setSearch(e.target.value)} />
            <div className="mt-2 overflow-x-auto">
              <table className="xl-table w-full text-[13px]">
                <thead><tr><th className="text-left">Return no</th><th className="text-left">Date</th><th className="text-left">{w.party}</th><th className="text-left">Against {w.bill}</th><th className="text-left">Status</th><th className="text-right">Amount</th></tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={`${r.source}:${r.id}`} className="cursor-pointer hover:bg-slate-50" onClick={() => (r.source === "BILL" ? p.onOpenBill(r.id) : void openNote(r.id))}>
                      <td><button type="button" className="font-mono font-semibold text-cobalt-800 underline-offset-2 hover:underline">{r.noteNumber}</button></td>
                      <td className="tabular-nums">{shownDate(r.noteDate, p.calendar)}</td>
                      <td>{r.partyName}</td>
                      <td>{r.against ?? <span className="text-slate-400">no {w.bill}</span>}</td>
                      <td><Pill text={r.state} tone={r.state === "POSTED" ? "green" : "red"} /></td>
                      <td className="text-right tabular-nums">{money(r.totalAmount)}</td>
                    </tr>
                  ))}
                  {!rows.length && <tr><td colSpan={6} className="py-6 text-center text-slate-500">No returns in {p.fyCode}.</td></tr>}
                </tbody>
              </table>
            </div>
          </>
        )}

        {view.page === "new" && (
          <NewReturnForm {...p} invoiceId={view.invoiceId} onPosted={(message, noteId) => {
            p.dirtyRef.current = false;
            void load();
            if (noteId) void openNote(noteId); else setView({ page: "list" });
            void dlg.info(message, { title: "Return posted" });
          }} />
        )}

        {view.page === "note" && <Note key={`${view.doc.id}:${view.doc.state}`} {...p} doc={view.doc} onReversed={(doc) => { setView({ page: "note", doc }); void load(); }} />}
      </div>
    </div>
  );
}

function Note(p: ReturnsProps & { doc: ReturnNoteDoc; onReversed: (d: ReturnNoteDoc) => void }) {
  const { doc } = p, w = returnWords(p.kind), dlg = useDialog();
  const [reversing, setReversing] = useState(false);
  const today = defaultDate(undefined);
  const [date, setDate] = useState(today < doc.noteDate ? doc.noteDate : today);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const reverse = async () => {
    if (reason.trim().length < 3) return void dlg.warning("Give a reason (at least 3 characters).");
    setBusy(true);
    try { p.onReversed((await returnsApi.reverse(doc.id, p.companyId, { userId: p.userId, date, reason: reason.trim() })).document); }
    catch (e) { void dlg.error((e as Error).message); }
    finally { setBusy(false); }
  };

  const fact = (label: string, value: string | null | undefined) => value ? <div><dt className="text-[11px] text-slate-500">{label}</dt><dd className="text-slate-800">{value}</dd></div> : null;
  return (
    <div className="mt-3 rounded border border-slate-300 bg-white p-4 text-[13px]">
      <div className="flex flex-wrap items-center gap-2"><span className="font-mono text-[15px] font-semibold">{doc.noteNumber}</span><Pill text={doc.state} tone={doc.state === "POSTED" ? "green" : "red"} /></div>
      <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {fact(w.party, `${doc.partyCode} ${doc.partyName}`)}
        {fact("Return date", shownDate(doc.noteDate, p.calendar))}
        {fact(`Against ${w.bill}`, doc.invoiceNumber ?? `no ${w.bill}`)}
        {fact("Old bill no.", doc.referenceNo)}
        {fact("Old bill date", shownDate(doc.referenceDate, p.calendar))}
        {fact(w.note, doc.partyNoteNo)}
        {fact("Reason", doc.reason)}
        {fact("Voucher", doc.voucherNumber)}
        {fact("Reversal voucher", doc.reversalVoucherNumber)}
      </dl>
      <div className="mt-3 overflow-x-auto">
        <table className="xl-table w-full">
          <thead><tr><th className="text-left">#</th><th className="text-left">Product</th><th className="text-right">Qty</th><th className="text-left">Unit</th><th className="text-right">Rate</th><th className="text-right">Amount</th></tr></thead>
          <tbody>
            {doc.lines.map((l) => (
              <tr key={l.id}><td>{l.lineNumber}</td><td>{l.code} {l.description}{l.batchNo ? ` (batch ${l.batchNo})` : ""}</td><td className="text-right tabular-nums">{Number(l.qty)}</td><td>{l.unit}</td><td className="text-right tabular-nums">{money(l.rate)}</td><td className="text-right tabular-nums">{money(l.basicAmount)}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="ml-auto mt-3 grid w-full max-w-xs grid-cols-[1fr_auto] gap-x-4 tabular-nums">
        <dt>Goods</dt><dd className="text-right">{money(doc.basicAmount)}</dd>
        {doc.terms.map((t) => <div key={t.id} className="contents"><dt>{t.name}{t.rate ? ` ${Number(t.rate)}%` : ""}</dt><dd className="text-right">{t.nature === "DEDUCTIVE" ? "−" : ""}{money(t.amount)}</dd></div>)}
        <dt className="border-t border-slate-300 font-semibold">Total</dt><dd className="border-t border-slate-300 text-right font-semibold">{money(doc.totalAmount)}</dd>
      </dl>
      {doc.state === "POSTED" && !reversing && <button type="button" className="btn mt-3" onClick={() => setReversing(true)}>Reverse this return</button>}
      {reversing && doc.state === "POSTED" && (
        <div className="mt-3 flex flex-wrap items-start gap-3 border-t border-slate-200 pt-3">
          <label className="text-[12px]">Reversal date ({p.calendar})<DateInput fieldName="reversalDate" value={date} onChange={setDate} calendar={p.calendar} hasError={false} onBlurField={() => {}} /></label>
          <label className="min-w-[200px] flex-1 text-[12px]">Reason *<input className="fld" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
          <button type="button" disabled={busy} className="btn btn-danger mt-4" onClick={() => void reverse()}>Reverse</button>
          <button type="button" className="btn mt-4" onClick={() => setReversing(false)}>Cancel</button>
        </div>
      )}
    </div>
  );
}
