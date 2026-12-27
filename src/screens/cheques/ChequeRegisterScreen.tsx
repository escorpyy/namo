import { Fragment, useCallback, useEffect, useState, type MutableRefObject } from "react";
import { chequeApi, type ChequeEventRow, type ChequeList, type ChequeRow } from "../../api";
import { DateInput } from "../../components/DateInput";
import { MasterReferencePicker } from "../../components/MasterReferencePicker";
import { focusStep } from "../../components/purchase/Bits";
import { useOnMasterChanged } from "../../lib/masterEvents";
import { adToBs, isValidAd } from "../../lib/nepaliDate";
import { fmtMinor, minor, todayLocal } from "../../lib/ledgerReportLayout";
import { NEXT_STATUS, type ChequeDirection, type ChequeStatus } from "../../../shared/cheque";
import type { StatusInfo } from "../../types";
import { useScreenRefresh } from "../../shell/useScreenRefresh";

type Props = {
  direction: ChequeDirection; companyId: number; branchId: number; userId: number; calendar: "BS" | "AD";
  setStatus: (s: StatusInfo) => void; dirtyRef: MutableRefObject<boolean>;
};

const blank = () => ({ partyId: "", bankLedgerId: "", drawerBank: "", chequeNumber: "", chequeDate: "", amount: "", remarks: "" });
const input = "h-8 rounded border border-slate-300 bg-white px-2 text-[13px]";
const label = (s: string) => s[0] + s.slice(1).toLowerCase();
const isOpen = (r: ChequeRow) => r.status === "PENDING" || r.status === "DEPOSITED";

export default function ChequeRegisterScreen(p: Props) {
  const received = p.direction === "RECEIVED";
  const [data, setData] = useState<ChequeList>({ rows: [], parties: [], banks: [] });
  const [form, setForm] = useState(blank);
  const [filter, setFilter] = useState("OPEN"), [search, setSearch] = useState("");
  const [actionDate, setActionDate] = useState(todayLocal), [note, setNote] = useState("");
  const [history, setHistory] = useState<{ id: number; rows: ChequeEventRow[] } | null>(null);
  const [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const date = (v: string) => (p.calendar === "BS" ? (adToBs(v) ?? v).replace(/-/g, ".") : v);
  const set = (k: keyof ReturnType<typeof blank>, v: string) => { setForm((f) => ({ ...f, [k]: v })); p.dirtyRef.current = true; };

  const load = useCallback(async () => {
    try {
      setData(await chequeApi.list({ companyId: p.companyId, branchId: p.branchId, direction: p.direction }));
      setHistory(null);
    } catch (e) { setError((e as Error).message); }
  }, [p.companyId, p.branchId, p.direction]);
  useEffect(() => { p.dirtyRef.current = false; void load(); }, [load, p.dirtyRef]);
  useScreenRefresh(load);
  useOnMasterChanged(load); // a party created with Ctrl+M, or changed in another tab, shows up here
  const options = (list: ChequeList["banks"]) => list.map((x) => ({ value: String(x.id), label: `${x.code} ${x.name}`, code: x.code, name: x.name }));

  const rows = data.rows.filter((r) =>
    (filter === "ALL" || (filter === "OPEN" ? isOpen(r) : r.status === filter)) &&
    `${r.party} ${r.chequeNumber} ${r.drawerBank} ${r.bank ?? ""}`.toLowerCase().includes(search.trim().toLowerCase()));
  const total = (list: ChequeRow[]) => fmtMinor(list.reduce((n, r) => n + minor(r.amount), 0n));
  const open = data.rows.filter(isOpen), due = open.filter((r) => r.chequeDate <= todayLocal()), bounced = data.rows.filter((r) => r.status === "BOUNCED");

  useEffect(() => {
    p.setStatus({ mode: "new", count: data.rows.length, shown: rows.length, message: received ? "Cheques received" : "Cheques issued", kind: "info" });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.rows.length, rows.length, received]);

  async function run(work: () => Promise<unknown>, after?: () => void) {
    setBusy(true); setError("");
    try { await work(); after?.(); await load(); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  function add(e: React.FormEvent) {
    e.preventDefault();
    if (!form.partyId) return setError("Select a party.");
    if (!received && !form.bankLedgerId) return setError("Select the bank the cheque is drawn on.");
    if (!isValidAd(form.chequeDate)) return setError("Enter a valid cheque date.");
    void run(() => chequeApi.create({
      ...form, partyId: Number(form.partyId), bankLedgerId: form.bankLedgerId ? Number(form.bankLedgerId) : null,
      companyId: p.companyId, branchId: p.branchId, direction: p.direction, userId: p.userId, entryDate: todayLocal(),
    }), () => { setForm(blank()); p.dirtyRef.current = false; });
  }
  const mark = (r: ChequeRow, status: ChequeStatus) => {
    if (!isValidAd(actionDate)) return setError("Enter a valid status date.");
    void run(() => chequeApi.setStatus(r.id, { companyId: p.companyId, userId: p.userId, status, date: actionDate, note }), () => setNote(""));
  };
  const toggleHistory = async (id: number) => {
    if (history?.id === id) return setHistory(null);
    try { setHistory({ id, rows: await chequeApi.history(id, p.companyId) }); } catch (e) { setError((e as Error).message); }
  };

  return (
    <div className="h-full overflow-auto p-3 text-[13px]">
      <h1 className="text-[16px] font-semibold">{received ? "Received cheques" : "Issued cheques"}</h1>
      <p className="mb-3 text-slate-500">
        This register does not post to the ledger. Enter a Cash / Bank Voucher when a cheque clears.
      </p>

      <form onSubmit={add} className="mb-3 flex flex-wrap items-end gap-2 rounded border border-slate-200 bg-slate-50 p-2">
        <div className="grid w-64 gap-1">Party
          <MasterReferencePicker fieldName="partyId" label="Party" scopeKey="cheque-parties" contextKey={String(p.companyId)} placeholder="Choose party…" required
            value={form.partyId} options={options(data.parties)} onChange={(v) => set("partyId", v)} onCommit={(el, dir) => focusStep(el, dir)}
            createMaster={{ key: "party", defaults: { glType: received ? "CUSTOMER" : "VENDOR" } }} />
        </div>
        {received && <label className="grid gap-1">Cheque’s bank
          <input className={`${input} w-40`} maxLength={50} data-field="drawerBank" value={form.drawerBank} onChange={(e) => set("drawerBank", e.target.value)} />
        </label>}
        <div className="grid w-56 gap-1">{received ? "Deposit to" : "Our bank"}
          <MasterReferencePicker fieldName="bankLedgerId" label="Bank ledger" scopeKey="cheque-banks" contextKey={String(p.companyId)} required={!received}
            placeholder={received ? "Not set" : "Choose bank…"} value={form.bankLedgerId} options={options(data.banks)}
            onChange={(v) => set("bankLedgerId", v)} onCommit={(el, dir) => focusStep(el, dir)} />
        </div>
        <label className="grid gap-1">Cheque no.
          <input className={`${input} w-32`} maxLength={30} data-field="chequeNumber" value={form.chequeNumber} onChange={(e) => set("chequeNumber", e.target.value)} required />
        </label>
        <div className="grid w-36 gap-1">Cheque date
          <DateInput fieldName="chequeDate" value={form.chequeDate} onChange={(v) => set("chequeDate", v)} calendar={p.calendar} hasError={false} onBlurField={() => {}} />
        </div>
        <label className="grid gap-1">Amount
          <input className={`${input} w-32 text-right`} inputMode="decimal" data-field="amount" value={form.amount} onChange={(e) => set("amount", e.target.value)} required />
        </label>
        <label className="grid gap-1">Remarks
          <input className={`${input} w-52`} maxLength={200} data-field="remarks" value={form.remarks} onChange={(e) => set("remarks", e.target.value)} />
        </label>
        <button className="h-8 rounded bg-slate-800 px-3 text-white disabled:opacity-50" disabled={busy}>Add cheque</button>
      </form>

      {error && <p role="alert" className="mb-2 text-rose-700">{error}</p>}
      <p className="mb-2 flex flex-wrap gap-x-6">
        <span>Open: <b>{open.length}</b>, {total(open)}</span>
        <span>Due today or earlier: <b>{due.length}</b>, {total(due)}</span>
        <span className={bounced.length ? "text-rose-700" : ""}>Bounced: <b>{bounced.length}</b>, {total(bounced)}</span>
      </p>
      <div className="mb-2 flex flex-wrap items-end gap-2">
        <select aria-label="Show status" className={input} value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="OPEN">Open</option><option value="ALL">All</option>
          {Object.keys(NEXT_STATUS[p.direction]).map((s) => <option key={s} value={s}>{label(s)}</option>)}
        </select>
        <input aria-label="Search" className={input} placeholder="Search party, number or bank" value={search} onChange={(e) => setSearch(e.target.value)} />
        <div className="ml-auto flex items-end gap-2">
          <div className="grid w-36 gap-1">Status date
            <DateInput fieldName="actionDate" value={actionDate} onChange={setActionDate} calendar={p.calendar} hasError={false} onBlurField={() => {}} />
          </div>
          <input aria-label="Status note" className={input} maxLength={200} placeholder="Note for the next change" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="rpt w-full">
          <thead><tr className="text-left text-slate-500">
            <th>Cheque date</th><th>Party</th><th>Cheque no.</th><th>Bank</th><th className="text-right">Amount</th><th>Status</th><th>Change to</th>
          </tr></thead>
          <tbody>
            {rows.map((r) => (
              <Fragment key={r.id}>
                <tr className="border-t border-slate-200">
                  <td className={isOpen(r) && r.chequeDate <= todayLocal() ? "font-semibold text-rose-700" : ""}>{date(r.chequeDate)}</td>
                  <td>{r.party}{r.remarks && <div className="text-slate-500">{r.remarks}</div>}</td>
                  <td>{r.chequeNumber}</td>
                  <td>{[r.drawerBank, r.bank].filter(Boolean).join(" to ")}</td>
                  <td className="text-right tabular-nums">{fmtMinor(minor(r.amount))}</td>
                  <td><button className="underline" onClick={() => void toggleHistory(r.id)} title="Show history">{label(r.status)}</button></td>
                  <td>
                    <select aria-label={`Change status of cheque ${r.chequeNumber}`} className={input} value="" disabled={busy}
                      onChange={(e) => mark(r, e.target.value as ChequeStatus)}>
                      <option value="">Select</option>
                      {(NEXT_STATUS[p.direction][r.status] ?? []).map((s) => <option key={s} value={s}>{label(s)}</option>)}
                    </select>
                  </td>
                </tr>
                {history?.id === r.id && (
                  <tr><td colSpan={7} className="bg-slate-50 text-slate-600">
                    {history.rows.map((h, i) => <div key={i}>{date(h.eventDate)}: {label(h.status)}{h.note && `, ${h.note}`}</div>)}
                  </td></tr>
                )}
              </Fragment>
            ))}
            {!rows.length && <tr><td colSpan={7} className="py-4 text-slate-500">No cheques match. Add one above or change the filter.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
