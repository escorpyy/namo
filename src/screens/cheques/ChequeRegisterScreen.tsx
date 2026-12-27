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

const blank = () => ({ partyId: "", bankLedgerId: "", drawerBank: "", chequeNumber: "", chequeDate: "", amount: "", remarks: "", refNo: "", issuerName: "", issuerType: "", agentId: "", instrument: "CHEQUE", fee: "" });
const days = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
// Nepali fiscal year of a date (starts in Shrawan, BS month 4), as 2083/84.
const fyOf = (ad: string) => {
  const [y, m] = (adToBs(ad) ?? "").split("-").map(Number);
  if (!y) return "";
  const start = m >= 4 ? y : y - 1;
  return `${start}/${String(start + 1).slice(-2)}`;
};
const input = "h-8 rounded border border-slate-300 bg-white px-2 text-[13px]";
const label = (s: string) => s[0] + s.slice(1).toLowerCase();
const isOpen = (r: ChequeRow) => r.status === "PENDING" || r.status === "DEPOSITED";

export default function ChequeRegisterScreen(p: Props) {
  const received = p.direction === "RECEIVED";
  const [data, setData] = useState<ChequeList>({ rows: [], parties: [], banks: [], agents: [], partyBanks: [], settings: [], books: [], notes: [] });
  const [editId, setEditId] = useState<number | null>(null), [depositTo, setDepositTo] = useState("");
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
    `${r.party} ${r.chequeNumber} ${r.drawerBank} ${r.bank ?? ""} ${r.voucherNo ?? ""} ${r.refNo} ${r.issuerName} ${r.agent ?? ""}`.toLowerCase().includes(search.trim().toLowerCase()));
  const total = (list: ChequeRow[]) => fmtMinor(list.reduce((n, r) => n + minor(r.amount), 0n));
  const open = data.rows.filter(isOpen), due = open.filter((r) => r.chequeDate <= todayLocal()), bounced = data.rows.filter((r) => r.status === "BOUNCED");

  useEffect(() => {
    p.setStatus({ mode: "new", count: data.rows.length, shown: rows.length, message: received ? "Cheques received" : "Cheques issued", kind: "info" });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.rows.length, rows.length, received]);

  // Masters fill what is still empty; anything already typed is kept.
  const pickParty = (v: string) => {
    const b = data.partyBanks.find((x) => String(x.partyId) === v);
    set("partyId", v);
    if (b) setForm((f) => ({ ...f, drawerBank: f.drawerBank || (received ? b.bankName : ""), issuerName: f.issuerName || (b.accountName ?? ""), issuerType: f.issuerType || (b.holderType ?? "") }));
  };
  const nextLeaf = (bank: string) => data.books.find((b) => String(b.bankLedgerId) === bank && b.next);
  const ipsFee = (bank: string) => String(Number(data.settings.find((x) => String(x.bankLedgerId) === bank)?.ipsCharge ?? 0) || "");
  const pickBank = (v: string) => {
    set("bankLedgerId", v);
    if (!received) setForm((f) => ({ ...f, chequeNumber: f.chequeNumber || (f.instrument === "CHEQUE" ? nextLeaf(v)?.next ?? "" : ""), fee: f.instrument === "IPS" ? f.fee || ipsFee(v) : f.fee }));
  };
  const skipped = data.books.filter((b) => String(b.bankLedgerId) === form.bankLedgerId).flatMap((b) => b.skipped);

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
    const body = {
      ...form, partyId: Number(form.partyId), bankLedgerId: form.bankLedgerId ? Number(form.bankLedgerId) : null,
      agentId: form.agentId ? Number(form.agentId) : null,
      companyId: p.companyId, branchId: p.branchId, direction: p.direction, userId: p.userId, entryDate: todayLocal(),
    };
    void run(() => (editId ? chequeApi.update(editId, body) : chequeApi.create(body)), reset);
  }
  const reset = () => { setForm(blank()); setEditId(null); p.dirtyRef.current = false; };
  const edit = (r: ChequeRow) => {
    setEditId(r.id); setError("");
    setForm({
      partyId: String(r.partyId), bankLedgerId: r.bankLedgerId ? String(r.bankLedgerId) : "", drawerBank: r.drawerBank, chequeNumber: r.chequeNumber,
      chequeDate: r.chequeDate, amount: String(Number(r.amount)), remarks: r.remarks, refNo: r.refNo, issuerName: r.issuerName, issuerType: r.issuerType,
      agentId: r.agentId ? String(r.agentId) : "", instrument: r.instrument, fee: Number(r.fee) ? String(Number(r.fee)) : "",
    });
  };
  const mark = (r: ChequeRow, status: ChequeStatus) => {
    if (!isValidAd(actionDate)) return setError("Enter a valid status date.");
    void run(() => chequeApi.setStatus(r.id, { companyId: p.companyId, userId: p.userId, status, date: actionDate, note, bankLedgerId: depositTo ? Number(depositTo) : null }), () => { setNote(""); if (editId === r.id) reset(); });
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
            value={form.partyId} options={options(data.parties)} onChange={pickParty} onCommit={(el, dir) => focusStep(el, dir)}
            createMaster={{ key: "party", defaults: { glType: received ? "CUSTOMER" : "VENDOR" } }} />
        </div>
        {received && <label className="grid gap-1">Cheque’s bank
          <input className={`${input} w-40`} maxLength={50} data-field="drawerBank" value={form.drawerBank} onChange={(e) => set("drawerBank", e.target.value)} />
        </label>}
        <div className="grid w-56 gap-1">{received ? "Deposit to" : "Our bank"}
          <MasterReferencePicker fieldName="bankLedgerId" label="Bank ledger" scopeKey="cheque-banks" contextKey={String(p.companyId)} required={!received}
            placeholder={received ? "Not set" : "Choose bank…"} value={form.bankLedgerId} options={options(data.banks)}
            onChange={pickBank} onCommit={(el, dir) => focusStep(el, dir)} />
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
        <label className="grid gap-1">Reference no.
          <input className={`${input} w-32`} maxLength={30} data-field="refNo" value={form.refNo} onChange={(e) => set("refNo", e.target.value)} />
        </label>
        <label className="grid gap-1">{received ? "Cheque issuer name" : "Payee name on cheque"}
          <input className={`${input} w-48`} maxLength={100} data-field="issuerName" value={form.issuerName} onChange={(e) => set("issuerName", e.target.value)} />
        </label>
        <label className="grid gap-1">I/F
          <select className={input} data-field="issuerType" value={form.issuerType} onChange={(e) => set("issuerType", e.target.value)}>
            <option value="">-</option><option value="I">I</option><option value="F">F</option>
          </select>
        </label>
        {!received && <>
          <label className="grid gap-1">Type
            <select className={input} data-field="instrument" value={form.instrument} onChange={(e) => { const v = e.target.value; set("instrument", v); setForm((f) => ({ ...f, chequeNumber: f.chequeNumber === nextLeaf(f.bankLedgerId)?.next ? "" : f.chequeNumber, fee: v === "IPS" ? f.fee || ipsFee(f.bankLedgerId) : "" })); }}>
              <option value="CHEQUE">Cheque</option><option value="IPS">IPS</option>
            </select>
          </label>
          <label className="grid gap-1">Fee
            <input className={`${input} w-24 text-right`} inputMode="decimal" data-field="fee" value={form.fee} onChange={(e) => set("fee", e.target.value)} />
          </label>
        </>}
        <div className="grid w-48 gap-1">Agent
          <MasterReferencePicker fieldName="agentId" label="Agent" scopeKey="agents" contextKey={String(p.companyId)} placeholder="Optional" value={form.agentId}
            options={options(data.agents)} onChange={(v) => set("agentId", v)} onCommit={(el, dir) => focusStep(el, dir)} createMaster={{ key: "agents" }} />
        </div>
        <label className="grid gap-1">Other details
          <input className={`${input} w-52`} maxLength={200} data-field="remarks" value={form.remarks} onChange={(e) => set("remarks", e.target.value)} />
        </label>
        <button className="h-8 rounded bg-slate-800 px-3 text-white disabled:opacity-50" disabled={busy}>{editId ? "Save changes" : "Add cheque"}</button>
        {editId && <button type="button" className="h-8 rounded border border-slate-300 px-3" onClick={reset}>Cancel edit</button>}
      </form>
      {!received && skipped.length > 0 && <p className="mb-2 text-slate-600">Skipped cheque leaves of this bank: {skipped.join(", ")}</p>}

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
          {received && <select aria-label="Deposit bank for the next change" className={input} value={depositTo} onChange={(e) => setDepositTo(e.target.value)}>
            <option value="">Deposit bank (if not set)</option>{data.banks.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>}
          <input aria-label="Status note" list="cheque-notes" className={input} maxLength={200} placeholder="Note or bounce reason" value={note} onChange={(e) => setNote(e.target.value)} />
          <datalist id="cheque-notes">{data.notes.map((n) => <option key={n} value={n} />)}</datalist>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="rpt w-full">
          <thead><tr className="whitespace-nowrap text-left text-slate-500">
            {(received
              ? ["FY", "R.No", "Reference no.", "Cheque issuer name", "I/F", "Bank name", "Cheque no.", "Cheque date", "Party name", "Cheque amount", "Status", "Status date", "Agent", "Other details", "Chq date (AD)", "Status date (AD)", "Days", "Deposit bank"]
              : ["FY", "Voucher no.", "Reference no.", "Date", "Bank", "Type", "Cheque / ref", "Party name", "Payee name", "I/F", "Amount", "Fee", "Status", "Status date", "Agent", "Other details", "Date (AD)", "Status date (AD)", "Days"]
            ).map((h) => <th key={h} className="px-2">{h}</th>)}
            <th className="px-2">Change to</th>
          </tr></thead>
          <tbody>
            {rows.map((r) => {
              const late = isOpen(r) && r.chequeDate <= todayLocal();
              const chq = <td className={late ? "px-2 font-semibold text-rose-700" : "px-2"}>{date(r.chequeDate)}</td>;
              const money = <td className="px-2 text-right tabular-nums">{fmtMinor(minor(r.amount))}</td>;
              const state = <td className="px-2"><button className="underline" onClick={() => void toggleHistory(r.id)} title="Show history">{label(r.status)}</button></td>;
              const tail = <><td className="px-2">{date(r.statusDate)}</td><td className="px-2">{r.agent}</td><td className="px-2">{r.remarks}</td>
                <td className="px-2">{r.chequeDate}</td><td className="px-2">{r.statusDate}</td><td className="px-2 text-right">{days(r.chequeDate, r.statusDate)}</td></>;
              return (
              <Fragment key={r.id}>
                <tr className="whitespace-nowrap border-t border-slate-200">
                  <td className="px-2">{fyOf(r.chequeDate)}</td><td className="px-2">{r.voucherNo}</td><td className="px-2">{r.refNo}</td>
                  {received ? <>
                    <td className="px-2">{r.issuerName || r.party}</td><td className="px-2">{r.issuerType}</td><td className="px-2">{r.drawerBank}</td>
                    <td className="px-2">{r.chequeNumber}</td>{chq}<td className="px-2">{r.party}</td>{money}{state}{tail}<td className="px-2">{r.bank}</td>
                  </> : <>
                    {chq}<td className="px-2">{r.bank}</td><td className="px-2">{r.instrument === "IPS" ? "IPS" : "Cheque"}</td><td className="px-2">{r.chequeNumber}</td>
                    <td className="px-2">{r.party}</td><td className="px-2">{r.issuerName}</td><td className="px-2">{r.issuerType}</td>{money}
                    <td className="px-2 text-right tabular-nums">{fmtMinor(minor(r.fee))}</td>{state}{tail}
                  </>}
                  <td className="px-2">
                    <select aria-label={`Change status of cheque ${r.chequeNumber}`} className={input} value="" disabled={busy}
                      onChange={(e) => mark(r, e.target.value as ChequeStatus)}>
                      <option value="">Select</option>
                      {(NEXT_STATUS[p.direction][r.status] ?? []).map((s) => <option key={s} value={s}>{label(s)}</option>)}
                    </select>
                    {r.status === "PENDING" && <button className="ml-2 underline" onClick={() => edit(r)}>Edit</button>}
                  </td>
                </tr>
                {history?.id === r.id && (
                  <tr><td colSpan={received ? 19 : 20} className="bg-slate-50 text-slate-600">
                    {history.rows.map((h, i) => <div key={i}>{date(h.eventDate)}: {label(h.status)}{h.note && `, ${h.note}`}</div>)}
                  </td></tr>
                )}
              </Fragment>
              );
            })}
            {!rows.length && <tr><td colSpan={received ? 19 : 20} className="py-4 text-slate-500">No cheques match. Add one above or change the filter.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
