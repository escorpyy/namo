import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { Plus, RefreshCw, RotateCcw, Save, X } from "lucide-react";
import { financialNoteApi } from "../../api";
import { DateInput } from "../../components/DateInput";
import { useDialog } from "../../components/Dialog";
import { ContextChips, money, Pill } from "../../components/purchase/Bits";
import { defaultDate } from "../../lib/purchaseForm";
import { useOpenRequest, type OpenRequest } from "../../lib/openRequest";

type NoteKind = "CREDIT" | "DEBIT";
type NoteState = "POSTED" | "REVERSED" | string;
type Party = { id: number; code: string; name: string; requiresSubLedger: boolean; isActive: boolean };
type SubLedger = { id: number; code: string; name: string; generalLedgerId: number | null; isActive: boolean };
type Ledger = { id: number; code: string; name: string; requiresSubLedger: boolean; isActive: boolean };
type FiscalYear = { code: string; startDate: string; endDate: string; isActive: boolean; isClosed: boolean; isCurrent: boolean };
type NoteLine = { generalLedgerId: number; glCode?: string; glName?: string; amount: string; narration?: string | null };
type NoteAllocation = { documentId: number; number: string; date: string; amount: string };
type NoteRow = {
  id: number; noteNumber: string; noteDate: string; fiscalYear: string; partyGLId: number; partyCode: string; partyName: string;
  subLedgerId: number | null; subLedgerName: string | null; partyReferenceNo: string | null; reason: string; totalAmount: string;
  appliedAmount: string; availableAmount: string; state: NoteState; voucherNumber: string | null;
};
type NoteDoc = NoteRow & { lines: NoteLine[]; allocations: NoteAllocation[] };
type AdjustmentLine = { key: number; generalLedgerId: string; amount: string; narration: string };
type AllocationRow = { key: number; documentId: string; amount: string };
type Props = {
  kind: NoteKind;
  companyId: number;
  branchId: number;
  branchName: string;
  fyCode: string;
  userId: number;
  calendar: "BS" | "AD";
  setStatus: (x: any) => void;
  dirtyRef: MutableRefObject<boolean>;
  openRequest?: OpenRequest | null;
};

const moneyCents = (cents: number) => money((cents / 100).toFixed(2));
const centsOf = (value: string | number | null | undefined) => {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};
const amountText = (value: string) => {
  const n = Number(value);
  return Number.isFinite(n) ? n.toFixed(2) : "0.00";
};
const today = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};

export interface FinancialNoteWorkspaceProps extends Props {}

/** Financial-only credit/debit note entry. It never reads or writes stock-return documents. */
export default function FinancialNoteWorkspace(p: FinancialNoteWorkspaceProps) {
  const dlg = useDialog();
  const title = p.kind === "CREDIT" ? "Sales credit notes" : "Purchase debit notes";
  const noteLabel = p.kind === "CREDIT" ? "Credit note" : "Debit note";
  const partyLabel = p.kind === "CREDIT" ? "Customer" : "Vendor";
  const [lookups, setLookups] = useState<{ parties: Party[]; subLedgers: SubLedger[]; ledgers: Ledger[]; fiscalYears: FiscalYear[] } | null>(null);
  const [loadError, setLoadError] = useState("");
  const [rows, setRows] = useState<NoteRow[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [message, setMessage] = useState("Loading financial note workspace…");
  const [busy, setBusy] = useState(false);
  const [partyId, setPartyId] = useState("");
  const [subLedgerId, setSubLedgerId] = useState("");
  const [noteDate, setNoteDate] = useState(today());
  const [partyReferenceNo, setPartyReferenceNo] = useState("");
  const [reason, setReason] = useState("");
  const lineKey = useRef(1);
  const [lines, setLines] = useState<AdjustmentLine[]>([{ key: 1, generalLedgerId: "", amount: "", narration: "" }]);
  const [openDocuments, setOpenDocuments] = useState<{ id: number; number: string; date: string; outstanding: string }[]>([]);
  const allocationKey = useRef(0);
  const [allocations, setAllocations] = useState<AllocationRow[]>([]);
  const [selected, setSelected] = useState<NoteDoc | null>(null);
  const [reversing, setReversing] = useState(false);
  const [reverseDate, setReverseDate] = useState(today());
  const [reverseReason, setReverseReason] = useState("");

  const loadList = useCallback(async () => {
    setLoadingList(true);
    try {
      const data = await financialNoteApi.list({ companyId: p.companyId, branchId: p.branchId, fiscalYear: p.fyCode, kind: p.kind });
      setRows(data.rows);
      setMessage(data.rows.length ? `${data.rows.length} saved ${noteLabel.toLowerCase()}${data.rows.length === 1 ? "" : "s"}` : `No ${noteLabel.toLowerCase()}s saved for FY ${p.fyCode}.`);
    } catch (error) {
      setMessage((error as Error).message);
      void dlg.error((error as Error).message, { title: `Could not load ${title.toLowerCase()}` });
    } finally { setLoadingList(false); }
  }, [dlg, noteLabel, p.branchId, p.companyId, p.fyCode, p.kind, title]);

  useEffect(() => {
    let live = true;
    financialNoteApi.lookups(p.companyId, p.kind)
      .then((data) => {
        if (!live) return;
        setLookups(data);
        const fy = data.fiscalYears.find((year) => year.code === p.fyCode);
        if (fy) setNoteDate(defaultDate(fy));
        else setNoteDate(today());
      })
      .catch((error: Error) => { if (live) { setLoadError(error.message); void dlg.error(error.message, { title: "Could not load financial note lookups" }); } });
    return () => { live = false; };
  }, [dlg, p.companyId, p.fyCode]);
  useEffect(() => { void loadList(); }, [loadList]);

  const activeParties = useMemo(() => (lookups?.parties ?? []).filter((item) => item.isActive), [lookups]);
  // Adjustment lines have no sub-ledger field in the financial-note API body.
  const activeLedgers = useMemo(() => (lookups?.ledgers ?? []).filter((item) => item.isActive && !item.requiresSubLedger), [lookups]);
  const party = activeParties.find((item) => String(item.id) === partyId);
  const eligibleSubs = useMemo(() => (lookups?.subLedgers ?? []).filter((item) => item.isActive && item.generalLedgerId === Number(partyId)), [lookups, partyId]);
  const totalCents = lines.reduce((sum, line) => sum + centsOf(line.amount), 0);
  const allocationTotalCents = allocations.reduce((sum, row) => sum + centsOf(row.amount), 0);
  const allocationExcessCents = Math.max(0, allocationTotalCents - totalCents);
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(noteDate) && !noteDate.startsWith("?");
  const fy = lookups?.fiscalYears.find((year) => year.code === p.fyCode);
  const dirty = !!(partyId || subLedgerId || partyReferenceNo || reason || (validDate && noteDate !== (fy ? defaultDate(fy) : today())) || lines.some((line) => line.generalLedgerId || line.amount || line.narration) || allocations.length);

  useEffect(() => {
    p.dirtyRef.current = dirty;
    return () => { p.dirtyRef.current = false; };
  }, [dirty, p.dirtyRef]);
  useEffect(() => {
    p.setStatus({ mode: "edit", count: rows.length, shown: rows.length, message, kind: loadingList ? "info" : "ok", hints: ["Select a party and adjustment ledger", "Preview & post saves the financial note", "No inventory adjustment"] });
  }, [loadingList, message, p.setStatus, rows.length]);

  useEffect(() => {
    let live = true;
    setOpenDocuments([]); setAllocations([]);
    if (!partyId) return;
    financialNoteApi.openDocuments({ companyId: p.companyId, kind: p.kind, partyGLId: Number(partyId), ...(subLedgerId ? { subLedgerId: Number(subLedgerId) } : {}) })
      .then((result) => { if (live) setOpenDocuments(result.rows.map((row) => ({ id: row.id, number: row.number, date: row.date, outstanding: row.outstanding }))); })
      .catch((error: Error) => { if (live) void dlg.error(error.message, { title: "Could not load open documents" }); });
    return () => { live = false; };
  }, [dlg, p.companyId, p.kind, partyId, subLedgerId]);

  const updateLine = (key: number, changes: Partial<AdjustmentLine>) => setLines((current) => current.map((line) => line.key === key ? { ...line, ...changes } : line));
  const addLine = () => setLines((current) => [...current, { key: ++lineKey.current, generalLedgerId: "", amount: "", narration: "" }]);
  const removeLine = (key: number) => setLines((current) => current.length <= 1 ? current : current.filter((line) => line.key !== key));
  const addAllocation = () => setAllocations((current) => current.length >= 100 ? current : [...current, { key: ++allocationKey.current, documentId: "", amount: "" }]);
  const updateAllocation = (key: number, changes: Partial<AllocationRow>) => setAllocations((current) => current.map((row) => row.key === key ? { ...row, ...changes } : row));
  const removeAllocation = (key: number) => setAllocations((current) => current.filter((row) => row.key !== key));
  const resetForm = () => {
    setPartyId(""); setSubLedgerId(""); setNoteDate(fy ? defaultDate(fy) : today()); setPartyReferenceNo(""); setReason("");
    setLines([{ key: ++lineKey.current, generalLedgerId: "", amount: "", narration: "" }]); setAllocations([]);
  };

  const selectRow = async (id: number) => {
    try {
      const doc = await financialNoteApi.get(id, p.companyId);
      setSelected(doc);
      setReversing(false); setReverseReason("");
      setReverseDate(today() < doc.noteDate ? doc.noteDate : today());
    } catch (error) { void dlg.error((error as Error).message); }
  };
  useOpenRequest(p.openRequest, (id) => { void selectRow(id); });

  const save = async () => {
    if (!party) return void dlg.warning(`Choose an active ${partyLabel.toLowerCase()}.`);
    if (party.requiresSubLedger && !subLedgerId) return void dlg.warning(`Choose a sub-ledger for ${party.name}.`);
    if (!validDate) return void dlg.warning(`Enter a valid note date in the ${p.calendar} calendar.`);
    if (fy && (noteDate < fy.startDate || noteDate > fy.endDate)) return void dlg.warning(`The note date must be within FY ${fy.code} (${fy.startDate} to ${fy.endDate}).`);
    if (!reason.trim()) return void dlg.warning("A reason is mandatory for a financial note.");
    const usableLines = lines.filter((line) => line.generalLedgerId && centsOf(line.amount) > 0);
    if (!usableLines.length || usableLines.length !== lines.filter((line) => line.generalLedgerId || line.amount || line.narration).length) return void dlg.warning("Enter at least one adjustment ledger and a positive amount for every started line.");
    if (totalCents <= 0) return void dlg.warning("The note total must be greater than zero.");
    const seenDocumentIds = new Set<string>();
    for (const [index, allocation] of allocations.entries()) {
      const document = openDocuments.find((item) => String(item.id) === allocation.documentId);
      if (!document || centsOf(allocation.amount) <= 0) return void dlg.warning(`Choose an open invoice/bill and enter a positive amount for application ${index + 1}.`);
      if (seenDocumentIds.has(allocation.documentId)) return void dlg.warning("Each invoice or bill can be selected only once.");
      seenDocumentIds.add(allocation.documentId);
      if (document.date > noteDate) return void dlg.warning(`${document.number} is dated after this note and cannot be applied.`);
      if (centsOf(allocation.amount) > centsOf(document.outstanding)) return void dlg.warning(`The application to ${document.number} cannot exceed its outstanding amount.`);
    }
    if (allocationTotalCents > totalCents) return void dlg.warning("The total applied across documents cannot exceed the note total.");

    const payload = {
      companyId: p.companyId, branchId: p.branchId, userId: p.userId, kind: p.kind, noteDate,
      partyGLId: party.id, ...(subLedgerId ? { subLedgerId: Number(subLedgerId) } : {}),
      ...(partyReferenceNo.trim() ? { partyReferenceNo: partyReferenceNo.trim() } : {}), reason: reason.trim(),
      lines: usableLines.map((line) => ({ generalLedgerId: Number(line.generalLedgerId), amount: amountText(line.amount), ...(line.narration.trim() ? { narration: line.narration.trim() } : {}) })),
      ...(allocations.length ? { allocations: allocations.map((row) => ({ documentId: Number(row.documentId), amount: amountText(row.amount) })) } : {}),
    };
    const confirmed = await dlg.confirm(
      <div className="space-y-2">
        <p>Post this {noteLabel.toLowerCase()} for <b>{party.name}</b>?</p>
        <p className="rounded-md bg-slate-50 p-2 text-[12px]">Date: {noteDate}<br />Adjustment total: <b>{moneyCents(totalCents)}</b>{allocations.length > 0 && <><br />Applied across {allocations.length} document{allocations.length === 1 ? "" : "s"} ({allocations.map((row) => `${openDocuments.find((doc) => String(doc.id) === row.documentId)?.number ?? "document"}: ${money(row.amount)}`).join(" · ")}): <b>{moneyCents(allocationTotalCents)}</b><br />Remaining unapplied: <b>{moneyCents(totalCents - allocationTotalCents)}</b></>}</p>
        <p className="text-[12px] font-medium text-amber-800">This is financial-only: no stock/inventory movement and no tax is calculated automatically. Tax ledger adjustments must be entered explicitly.</p>
        <p className="text-[12px]">Any cash refund or payment must be recorded separately in a Cash / Bank voucher.</p>
      </div>,
      { title: `Confirm ${noteLabel.toLowerCase()}`, confirmLabel: "Post note" },
    );
    if (!confirmed) return;
    setBusy(true);
    try {
      const result = await financialNoteApi.create(payload);
      const noteNo = result.result.noteNumber;
      setMessage(`${noteNo} posted · ${money(result.result.totalAmount)}`);
      resetForm(); setSelected(await financialNoteApi.get(result.result.id, p.companyId));
      await loadList();
      void dlg.success(`${noteNo} was posted. Voucher ${result.result.voucherNumber} created.`, { title: `${noteLabel} posted` });
    } catch (error) { void dlg.error((error as Error).message, { title: `Could not post ${noteLabel.toLowerCase()}` }); }
    finally { setBusy(false); }
  };

  const reverse = async () => {
    if (!selected || selected.state !== "POSTED") return;
    if (!reverseReason.trim() || reverseReason.trim().length < 3) return void dlg.warning("Give a reversal reason of at least 3 characters.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(reverseDate) || reverseDate.startsWith("?")) return void dlg.warning("Enter a valid reversal date.");
    const confirmed = await dlg.confirm(`Reverse ${selected.noteNumber}? This creates a financial reversal; it does not record a cash refund or change inventory.`, { title: "Reverse financial note", variant: "warning", confirmLabel: "Reverse note" });
    if (!confirmed) return;
    setBusy(true);
    try {
      await financialNoteApi.reverse(selected.id, p.companyId, { userId: p.userId, date: reverseDate, reason: reverseReason.trim() });
      const updated = await financialNoteApi.get(selected.id, p.companyId);
      setSelected(updated); setReversing(false); setReverseReason("");
      await loadList();
      void dlg.success(`${selected.noteNumber} was reversed.`, { title: "Note reversed" });
    } catch (error) { void dlg.error((error as Error).message, { title: "Could not reverse note" }); }
    finally { setBusy(false); }
  };

  const stateTone = (state: string) => state === "POSTED" ? "green" as const : state === "REVERSED" ? "red" as const : "slate" as const;
  if (loadError) return <main className="ledger flex min-h-0 flex-1 items-center justify-center p-6"><p className="text-rose-700">{loadError}</p></main>;
  if (!lookups) return <main className="ledger flex min-h-0 flex-1 items-center justify-center p-6 text-slate-500">Loading financial note lookups…</main>;

  return (
    <main data-purchase-document className="ledger flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-slate-200 bg-white px-5 py-3">
        <h1 className="lg-title">{title}</h1><ContextChips branchName={p.branchName} fyCode={p.fyCode} />
        <span className="flex-1" /><span className="text-[11px] font-medium text-slate-500">Financial ledger only · no inventory</span>
      </header>
      <div className="lg-scroll min-h-0 flex-1 overflow-y-auto px-4 py-3">
        <div className="mx-auto grid max-w-[1500px] grid-cols-1 items-start gap-3 2xl:grid-cols-[minmax(570px,1.2fr)_minmax(440px,0.8fr)]">
          <section className="lg-card min-w-0">
            <div className="lg-card-head flex items-center justify-between gap-3"><div><h2 className="lg-card-title">New {noteLabel.toLowerCase()}</h2><p className="lg-card-hint">Post an adjustment against the party control account.</p></div><Pill text="Financial only" tone="blue" /></div>
            <div className="space-y-3 p-3.5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block min-w-0"><span className="mb-1 block text-[12px] font-medium text-slate-600">{partyLabel} *</span>
                  <select className="fld w-full" value={partyId} onChange={(event) => { setPartyId(event.target.value); setSubLedgerId(""); }}>
                    <option value="">Select {partyLabel.toLowerCase()}…</option>{activeParties.map((item) => <option key={item.id} value={item.id}>{item.code} · {item.name}{item.requiresSubLedger ? " · sub-ledger required" : ""}</option>)}
                  </select>
                </label>
                <label className="block min-w-0"><span className="mb-1 block text-[12px] font-medium text-slate-600">Note date ({p.calendar}) *</span>
                  <DateInput fieldName="financialNote.date" value={noteDate} onChange={setNoteDate} calendar={p.calendar} hasError={!validDate} onBlurField={() => {}} />
                </label>
                {party?.requiresSubLedger && <label className="block min-w-0"><span className="mb-1 block text-[12px] font-medium text-slate-600">Party sub-ledger *</span>
                  <select className="fld w-full" value={subLedgerId} onChange={(event) => setSubLedgerId(event.target.value)}><option value="">Select sub-ledger…</option>{eligibleSubs.map((item) => <option key={item.id} value={item.id}>{item.code} · {item.name}</option>)}</select>
                </label>}
                <label className="block min-w-0"><span className="mb-1 block text-[12px] font-medium text-slate-600">Party reference no.</span><input className="fld w-full" maxLength={40} value={partyReferenceNo} onChange={(event) => setPartyReferenceNo(event.target.value)} placeholder="Optional external reference" /></label>
              </div>
              <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-[12px] leading-relaxed text-amber-950">
                <b>Financial-only note:</b> this screen never adjusts inventory. No tax is calculated automatically—enter any required tax ledger explicitly in the adjustment lines. A refund/payment is a separate Cash / Bank voucher.
              </div>
              <section className="overflow-hidden rounded-lg border border-slate-200">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2"><div><h3 className="text-[12px] font-semibold text-slate-800">Adjustment lines *</h3><p className="text-[11px] text-slate-500">Choose the posting ledger and enter the amount; tax is never inferred.</p></div><button type="button" className="btn h-8 px-2.5 text-[12px]" onClick={addLine}><Plus size={13} /> Add line</button></div>
                <div className="divide-y divide-slate-100">
                  {lines.map((line, index) => <div key={line.key} className="grid grid-cols-[minmax(170px,1fr)_105px_minmax(120px,0.7fr)_32px] items-end gap-2 px-3 py-2">
                    <label className="block min-w-0"><span className="mb-1 block text-[11px] text-slate-500">Adjustment ledger {index + 1} *</span><select className="fld w-full" value={line.generalLedgerId} onChange={(event) => updateLine(line.key, { generalLedgerId: event.target.value })}><option value="">Select ledger…</option>{activeLedgers.map((item) => <option key={item.id} value={item.id}>{item.code} · {item.name}{item.requiresSubLedger ? " (sub-ledger required)" : ""}</option>)}</select></label>
                    <label className="block min-w-0"><span className="mb-1 block text-[11px] text-slate-500">Amount *</span><input className="fld w-full text-right tabular-nums" inputMode="decimal" value={line.amount} onChange={(event) => updateLine(line.key, { amount: event.target.value.replace(/[^0-9.]/g, "") })} placeholder="0.00" /></label>
                    <label className="block min-w-0"><span className="mb-1 block text-[11px] text-slate-500">Narration</span><input className="fld w-full" maxLength={200} value={line.narration} onChange={(event) => updateLine(line.key, { narration: event.target.value })} placeholder="Optional" /></label>
                    <button type="button" disabled={lines.length === 1} className="mb-0.5 grid h-8 w-8 place-items-center rounded-md text-slate-500 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-30" aria-label={`Remove adjustment line ${index + 1}`} title="Remove line" onClick={() => removeLine(line.key)}><X size={15} /></button>
                  </div>)}
                </div>
                <div className="flex items-center justify-between bg-slate-50 px-3 py-2.5 text-[13px]"><span className="font-semibold text-slate-700">Live note total</span><b className="tabular-nums text-[16px] text-ink">{moneyCents(totalCents)}</b></div>
              </section>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block min-w-0"><span className="mb-1 block text-[12px] font-medium text-slate-600">Reason *</span><textarea className="fld min-h-[72px] w-full resize-y" maxLength={200} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Why is this financial adjustment being issued?" /></label>
                <section className="min-w-0 rounded-lg border border-slate-200">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2">
                    <div><h3 className="text-[12px] font-semibold text-slate-800">Optional applications to {p.kind === "CREDIT" ? "sales invoices" : "purchase bills"}</h3><p className="text-[11px] text-slate-500">Split this note across one or more open documents.</p></div>
                    <button type="button" className="btn h-8 px-2.5 text-[12px]" onClick={addAllocation} disabled={!partyId || openDocuments.length === 0 || allocations.length >= 100} title={allocations.length >= 100 ? "Maximum of 100 applications" : "Add an invoice or bill allocation"}><Plus size={13} /> Add application</button>
                  </div>
                  {allocations.length === 0 ? <p className="px-3 py-3 text-[11px] text-slate-500">Leave unapplied, or add documents to apply part or all of the note.</p> : <div className="divide-y divide-slate-100">
                    {allocations.map((allocation, index) => {
                      const selectedDoc = openDocuments.find((item) => String(item.id) === allocation.documentId);
                      return <div key={allocation.key} className="grid grid-cols-[minmax(0,1fr)_105px_30px] items-end gap-2 px-3 py-2">
                        <label className="block min-w-0"><span className="mb-1 block text-[10px] text-slate-500">{p.kind === "CREDIT" ? "Invoice" : "Bill"} {index + 1}</span><select className="fld w-full text-[11px]" aria-label={`Select ${p.kind === "CREDIT" ? "invoice" : "bill"} for application ${index + 1}`} value={allocation.documentId} onChange={(event) => updateAllocation(allocation.key, { documentId: event.target.value, amount: "" })}><option value="">Select document…</option>{openDocuments.map((item) => {
                          const usedElsewhere = allocations.some((other) => other.key !== allocation.key && other.documentId === String(item.id));
                          return <option key={item.id} value={item.id} disabled={usedElsewhere}>{item.number} · {item.date} · open {money(item.outstanding)}{usedElsewhere ? " · already selected" : ""}</option>;
                        })}</select>{selectedDoc && <span className="mt-0.5 block text-[10px] text-slate-500">Outstanding: {money(selectedDoc.outstanding)}</span>}</label>
                        <label className="block min-w-0"><span className="mb-1 block text-[10px] text-slate-500">Apply amount</span><input className="fld w-full text-right text-[11px] tabular-nums" aria-label={`Application amount ${index + 1}`} inputMode="decimal" value={allocation.amount} onChange={(event) => updateAllocation(allocation.key, { amount: event.target.value.replace(/[^0-9.]/g, "") })} placeholder="0.00" /></label>
                        <button type="button" className="mb-0.5 grid h-8 w-8 place-items-center rounded-md text-slate-500 hover:bg-rose-50 hover:text-rose-700" aria-label={`Remove application ${index + 1}`} title="Remove application" onClick={() => removeAllocation(allocation.key)}><X size={15} /></button>
                      </div>;
                    })}
                  </div>}
                  {partyId && openDocuments.length === 0 && <p className="px-3 pb-2 text-[11px] text-slate-500">No eligible open documents found; the entire note remains unapplied.</p>}
                  <div className="flex flex-wrap items-center justify-between gap-1 border-t border-slate-200 bg-slate-50 px-3 py-2 text-[11px]"><span>Applied: <b className={allocationTotalCents > totalCents ? "text-rose-700" : "text-slate-800"}>{moneyCents(allocationTotalCents)}</b></span><span>Remaining unapplied: <b>{moneyCents(Math.max(0, totalCents - allocationTotalCents))}</b></span></div>
                  {allocationExcessCents > 0 && <p role="alert" aria-live="assertive" className="border-t border-rose-200 bg-rose-50 px-3 py-2 text-[12px] leading-relaxed text-rose-800"><b>Allocation total exceeds the {noteLabel.toLowerCase()} balance.</b> Total allocated is {moneyCents(allocationTotalCents)} against a balance of {moneyCents(totalCents)} — {moneyCents(allocationExcessCents)} over. Reduce or remove application amounts before posting.</p>}
                </section>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-3">
                <button type="button" disabled={busy || !dirty} className="btn" onClick={async () => { if (dirty && await dlg.confirm("Clear the unsaved financial note entry?", { title: "Discard entry", variant: "warning", confirmLabel: "Clear entry" })) resetForm(); }}><X size={14} /> Clear</button>
                <button type="button" disabled={busy || allocationExcessCents > 0} className="btn btn-primary" title={allocationExcessCents > 0 ? "Reduce allocations so they do not exceed the note balance" : undefined} onClick={() => void save()}><Save size={14} /> Preview &amp; post</button>
              </div>
            </div>
          </section>

          <section className="lg-card min-w-0 overflow-hidden">
            <div className="lg-card-head flex items-center justify-between gap-3"><div><h2 className="lg-card-title">Recent {noteLabel.toLowerCase()}s</h2><p className="lg-card-hint">{loadingList ? "Refreshing…" : message}</p></div><button type="button" className="btn h-8 px-2.5 text-[12px]" onClick={() => void loadList()} disabled={loadingList} title="Refresh list"><RefreshCw size={13} className={loadingList ? "animate-spin" : ""} /> Refresh</button></div>
            <div className="max-h-[330px] overflow-auto">
              <table className="w-full min-w-[590px] text-[12px]">
                <thead className="sticky top-0 bg-slate-50 text-left text-[10px] uppercase tracking-wide text-slate-500"><tr><th className="px-3 py-2">Note / date</th><th className="px-3 py-2">Party</th><th className="px-3 py-2 text-right">Total</th><th className="px-3 py-2 text-right">Unapplied</th><th className="px-3 py-2">State</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((row) => <tr key={row.id} className={`cursor-pointer hover:bg-cobalt-50/60 ${selected?.id === row.id ? "bg-cobalt-50" : ""}`} onClick={() => void selectRow(row.id)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); void selectRow(row.id); } }} tabIndex={0} aria-label={`View ${row.noteNumber}`}>
                    <td className="px-3 py-2"><span className="block font-mono font-semibold text-cobalt-800">{row.noteNumber}</span><span className="text-[11px] text-slate-500">{row.noteDate}</span></td>
                    <td className="max-w-[180px] truncate px-3 py-2" title={`${row.partyCode} ${row.partyName}`}><span className="font-medium">{row.partyCode}</span><span className="ml-1 text-slate-600">{row.partyName}</span>{row.partyReferenceNo && <span className="block truncate text-[10px] text-slate-400">Ref. {row.partyReferenceNo}</span>}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{money(row.totalAmount)}</td><td className="px-3 py-2 text-right tabular-nums">{money(row.availableAmount)}</td><td className="px-3 py-2"><Pill text={row.state} tone={stateTone(row.state)} /></td>
                  </tr>)}
                  {!rows.length && <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-500">{loadingList ? "Loading notes…" : `No saved ${noteLabel.toLowerCase()}s for FY ${p.fyCode}.`}</td></tr>}
                </tbody>
              </table>
            </div>
            {selected && <div className="border-t border-slate-200 bg-slate-50/70 p-3.5">
              <div className="flex flex-wrap items-start justify-between gap-2"><div><div className="flex flex-wrap items-center gap-2"><h3 className="font-mono text-[14px] font-semibold text-cobalt-800">{selected.noteNumber}</h3><Pill text={selected.state} tone={stateTone(selected.state)} /></div><p className="mt-0.5 text-[12px] text-slate-600">{selected.partyCode} · {selected.partyName}{selected.subLedgerName ? ` · ${selected.subLedgerName}` : ""} · {selected.noteDate}</p><p className="mt-1 text-[12px] text-slate-700">Reason: {selected.reason}</p></div><button type="button" onClick={() => setSelected(null)} className="grid h-7 w-7 place-items-center rounded text-slate-500 hover:bg-white" aria-label="Close note details"><X size={15} /></button></div>
              <div className="mt-3 overflow-x-auto rounded border border-slate-200 bg-white"><table className="w-full min-w-[400px] text-[11px]"><thead className="bg-slate-50 text-left text-slate-500"><tr><th className="px-2.5 py-1.5">Adjustment ledger</th><th className="px-2.5 py-1.5">Narration</th><th className="px-2.5 py-1.5 text-right">Amount</th></tr></thead><tbody className="divide-y divide-slate-100">{selected.lines.map((line, index) => <tr key={`${line.generalLedgerId}:${index}`}><td className="px-2.5 py-1.5">{line.glCode} {line.glName}</td><td className="px-2.5 py-1.5 text-slate-500">{line.narration || "—"}</td><td className="px-2.5 py-1.5 text-right tabular-nums">{money(line.amount)}</td></tr>)}</tbody></table></div>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-600"><span>Total <b>{money(selected.totalAmount)}</b></span><span>Applied <b>{money(selected.appliedAmount)}</b></span><span>Unapplied <b>{money(selected.availableAmount)}</b></span>{selected.voucherNumber && <span>Voucher <b className="font-mono">{selected.voucherNumber}</b></span>}</div>
              {selected.allocations.length > 0 && <p className="mt-1 text-[11px] text-slate-600">Applied to: {selected.allocations.map((item) => `${item.number} (${money(item.amount)})`).join(" · ")}</p>}
              {selected.state === "POSTED" && !reversing && <button type="button" className="btn btn-danger mt-3 h-8 px-2.5 text-[12px]" onClick={() => { setReversing(true); setReverseDate(today() < selected.noteDate ? selected.noteDate : today()); }}><RotateCcw size={13} /> Reverse note</button>}
              {reversing && selected.state === "POSTED" && <div className="mt-3 grid grid-cols-1 items-end gap-2 border-t border-slate-200 pt-3 sm:grid-cols-[150px_minmax(180px,1fr)_auto_auto]">
                <label className="block"><span className="mb-1 block text-[11px] font-medium text-slate-600">Reversal date ({p.calendar})</span><DateInput fieldName="financialNote.reverseDate" value={reverseDate} onChange={setReverseDate} calendar={p.calendar} hasError={reverseDate.startsWith("?")} onBlurField={() => {}} /></label>
                <label className="block"><span className="mb-1 block text-[11px] font-medium text-slate-600">Reason for reversal *</span><input className="fld w-full" maxLength={200} value={reverseReason} onChange={(event) => setReverseReason(event.target.value)} /></label>
                <button type="button" className="btn btn-danger h-8" disabled={busy} onClick={() => void reverse()}><RotateCcw size={13} /> Reverse</button><button type="button" className="btn h-8" disabled={busy} onClick={() => { setReversing(false); setReverseReason(""); }}><X size={13} /> Cancel</button>
              </div>}
              <p className="mt-2 text-[10.5px] text-slate-500">A Cash / Bank refund or payment is separate and is not recorded by this note.</p>
            </div>}
          </section>
        </div>
      </div>
    </main>
  );
}
