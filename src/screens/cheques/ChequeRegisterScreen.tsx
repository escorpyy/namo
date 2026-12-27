import { Fragment, useCallback, useEffect, useState, type MutableRefObject } from "react";
import { chequeApi, type ChequeEventRow, type ChequeList, type ChequeRow } from "../../api";
import { DateInput } from "../../components/DateInput";
import { MasterReferencePicker } from "../../components/MasterReferencePicker";
import { focusStep } from "../../components/purchase/Bits";
import { useOnMasterChanged } from "../../lib/masterEvents";
import { adToBs, isValidAd } from "../../lib/nepaliDate";
import { fmtMinor, minor, todayLocal } from "../../lib/ledgerReportLayout";
import { NEXT_STATUS, dueText, fillTemplate, waNumber, type ChequeDirection, type ChequeStatus } from "../../../shared/cheque";
import { NEPAL_BANKS } from "../../../shared/nepalBanks";
import type { StatusInfo } from "../../types";
import { useScreenRefresh } from "../../shell/useScreenRefresh";

type Props = {
  direction: ChequeDirection; companyId: number; branchId: number; userId: number; calendar: "BS" | "AD";
  setStatus: (s: StatusInfo) => void; dirtyRef: MutableRefObject<boolean>;
};

const blank = () => ({ partyId: "", bankLedgerId: "", drawerBank: "", chequeNumber: "", chequeDate: "", amount: "", remarks: "", refNo: "", issuerName: "", issuerType: "", agentId: "", instrument: "CHEQUE", fee: "" });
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
const holder: Record<string, string> = { I: "Individual", F: "Firm" };
const needsFollowUp = (r: ChequeRow) => r.status === "BOUNCED" || (isOpen(r) && r.chequeDate < todayLocal());

export default function ChequeRegisterScreen(p: Props) {
  const received = p.direction === "RECEIVED";
  const [data, setData] = useState<ChequeList>({ rows: [], parties: [], banks: [], agents: [], partyBanks: [], settings: [], books: [], notes: [], positions: [], templates: [], responses: [], subAccounts: [] });
  const [editId, setEditId] = useState<number | null>(null);
  // The one row whose panel is open: choosing the bank for a status change, a follow-up, or a message.
  const [panel, setPanel] = useState<{ id: number; kind: "bank" | "follow" | "message"; status?: ChequeStatus; bank: string; sub: string; response: string; next: string; text: string } | null>(null);
  const [notice, setNotice] = useState("");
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
    (filter === "ALL" || (filter === "OPEN" ? isOpen(r) : filter === "FOLLOW" ? needsFollowUp(r) : r.status === filter)) &&
    `${r.party} ${r.chequeNumber} ${r.drawerBank} ${r.bank ?? ""} ${r.voucherNo ?? ""} ${r.refNo} ${r.issuerName} ${r.agent ?? ""}`.toLowerCase().includes(search.trim().toLowerCase()));
  if (filter === "FOLLOW") rows.sort((a, b) => (a.nextFollowUpDate ?? "").localeCompare(b.nextFollowUpDate ?? ""));
  const total = (list: ChequeRow[]) => fmtMinor(list.reduce((n, r) => n + minor(r.amount), 0n));
  const open = data.rows.filter(isOpen), due = open.filter((r) => r.chequeDate <= todayLocal()), bounced = data.rows.filter((r) => r.status === "BOUNCED");

  useEffect(() => {
    p.setStatus({ mode: "new", count: data.rows.length, shown: rows.length, message: received ? "Cheques received" : "Cheques issued", kind: "info" });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.rows.length, rows.length, received]);

  // Masters fill what is still empty; anything already typed is kept.
  const pickParty = (v: string) => {
    const b = data.partyBanks.find((x) => String(x.partyId) === v);
    const last = data.rows.filter((r) => String(r.partyId) === v).sort((a, c) => c.id - a.id)[0];
    set("partyId", v);
    setForm((f) => ({
      ...f, drawerBank: f.drawerBank || (received ? b?.bankName || last?.drawerBank || "" : ""),
      issuerName: f.issuerName || b?.accountName || last?.issuerName || "", issuerType: f.issuerType || b?.holderType || last?.issuerType || "",
    }));
  };
  const nextLeaf = (bank: string) => data.books.find((b) => String(b.bankLedgerId) === bank && b.next);
  const ipsFee = (bank: string) => String(Number(data.settings.find((x) => String(x.bankLedgerId) === bank)?.ipsCharge ?? 0) || "");
  const pickBank = (v: string) => {
    set("bankLedgerId", v);
    if (!received) setForm((f) => ({ ...f, chequeNumber: f.chequeNumber || (f.instrument === "CHEQUE" ? nextLeaf(v)?.next ?? "" : ""), fee: f.instrument === "IPS" ? f.fee || ipsFee(v) : f.fee }));
  };
  const skipped = data.books.filter((b) => String(b.bankLedgerId) === form.bankLedgerId).flatMap((b) => b.skipped);

  // Free money in the chosen bank after this cheque, against the minimum set for it.
  const position = data.positions.find((x) => String(x.bankLedgerId) === form.bankLedgerId);
  const minimum = Number(data.settings.find((x) => String(x.bankLedgerId) === form.bankLedgerId)?.minimumBalance ?? 0);
  const editing = data.rows.find((r) => r.id === editId && String(r.bankLedgerId) === form.bankLedgerId);
  const free = position && Number(position.balance) - Number(position.pending) + (editing ? Number(editing.amount) + Number(editing.fee) : 0);
  const after = free === undefined ? undefined : free - (Number(form.amount) || 0) - (Number(form.fee) || 0);
  const rupees = (n: number) => `${n < 0 ? "-" : ""}${fmtMinor(minor(Math.abs(n).toFixed(2)))}`;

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
  const accountsOf = (bank: string) => data.subAccounts.filter((x) => String(x.ledgerId) === bank);
  const send = (r: ChequeRow, status: ChequeStatus, bank: string, sub = "") => {
    if (!isValidAd(actionDate)) return setError("Enter a valid status date.");
    setNotice("");
    void run(async () => setNotice((await chequeApi.setStatus(r.id, { companyId: p.companyId, userId: p.userId, status, date: actionDate, note, bankLedgerId: bank ? Number(bank) : null, bankSubLedgerId: sub ? Number(sub) : null })).notice),
      () => { setNote(""); setPanel(null); if (editId === r.id) reset(); });
  };
  const blankPanel = (r: ChequeRow) => ({ id: r.id, bank: r.bankLedgerId ? String(r.bankLedgerId) : "", sub: "", response: r.followUp, next: r.nextFollowUpDate ?? "", text: "" });
  // A received cheque asks which bank it went to, and a bank with several accounts asks which one, on the cheque's own row.
  const mark = (r: ChequeRow, status: ChequeStatus) => {
    const severalAccounts = status === "CLEARED" && accountsOf(String(r.bankLedgerId)).length > 1;
    if (severalAccounts || (received && (status === "DEPOSITED" || (status === "CLEARED" && !r.bankLedgerId)))) return setPanel({ ...blankPanel(r), kind: "bank", status });
    send(r, status, "");
  };
  const message = (r: ChequeRow, template: string) => fillTemplate(template, {
    party: r.party, amount: fmtMinor(minor(r.amount)), chequeNo: r.chequeNumber, chequeDate: date(r.chequeDate),
    bank: (received ? r.drawerBank : r.bank) ?? "", status: label(r.status),
  });
  const saveFollowUp = (r: ChequeRow) => {
    if (!panel?.response.trim()) return setError("Enter what the party said.");
    void run(() => chequeApi.followUp(r.id, { companyId: p.companyId, userId: p.userId, response: panel.response, nextDate: panel.next }), () => setPanel(null));
  };
  const toggleHistory = async (id: number) => {
    if (history?.id === id) return setHistory(null);
    try { setHistory({ id, rows: await chequeApi.history(id, p.companyId) }); } catch (e) { setError((e as Error).message); }
  };

  const showAd = p.calendar === "BS";
  const adHeads = showAd ? ["Chq date (AD)", "Status date (AD)"] : [];
  const columns = (received ? 18 : 17) + adHeads.length + 1;

  return (
    <div className="h-full overflow-auto p-3 text-[13px]">
      <h1 className="text-[16px] font-semibold">{received ? "Received cheques" : "Issued cheques"}</h1>
      <p className="mb-3 text-slate-500">
        Marking a cheque Cleared makes a draft Cash / Bank Voucher: check it and post it. Bouncing it afterwards deletes the draft or reverses the posted voucher.
      </p>

      <form onSubmit={add} className="mb-3 flex flex-wrap items-end gap-2 rounded border border-slate-200 bg-slate-50 p-2">
        <div className="grid w-64 gap-1">Party
          <MasterReferencePicker fieldName="partyId" label="Party" scopeKey="cheque-parties" contextKey={String(p.companyId)} placeholder="Choose party…" required
            value={form.partyId} options={options(data.parties)} onChange={pickParty} onCommit={(el, dir) => focusStep(el, dir)}
            createMaster={{ key: "party", defaults: { glType: received ? "CUSTOMER" : "VENDOR" } }} />
        </div>
        {received && <label className="grid gap-1">Cheque’s bank
          <input className={`${input} w-40`} maxLength={50} data-field="drawerBank" list="cheque-bank-names" value={form.drawerBank} onChange={(e) => set("drawerBank", e.target.value.toUpperCase())} />
          <datalist id="cheque-bank-names">
            {[...new Set([...data.partyBanks.filter((b) => String(b.partyId) === form.partyId).map((b) => b.bankName), ...NEPAL_BANKS])].map((n) => <option key={n} value={n} />)}
          </datalist>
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
        <label className="grid gap-1">Name type (I/F)
          <select className={input} data-field="issuerType" value={form.issuerType} onChange={(e) => set("issuerType", e.target.value)}>
            <option value="">-</option><option value="I">I - Individual</option><option value="F">F - Firm</option>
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

      {!received && position && after !== undefined && (
        <p className={`mb-2 ${after < minimum ? "font-semibold text-rose-700" : "text-slate-600"}`}>
          Ledger balance {rupees(Number(position.balance))}, unposted cheques {rupees(Number(position.pending))}. Free after this cheque: {rupees(after)}
          {after < minimum && `, below the minimum of ${rupees(minimum)}`}.
        </p>
      )}
      {!received && form.bankLedgerId && !position && minimum > 0 && <p className="mb-2 text-slate-600">Minimum balance not checked: no open fiscal year covers today.</p>}
      {notice && <p role="status" className="mb-2 text-emerald-800">{notice}</p>}
      {error && <p role="alert" className="mb-2 text-rose-700">{error}</p>}
      <p className="mb-2 flex flex-wrap gap-x-6">
        <span>Open: <b>{open.length}</b>, {total(open)}</span>
        <span>Due today or earlier: <b>{due.length}</b>, {total(due)}</span>
        <span className={bounced.length ? "text-rose-700" : ""}>Bounced: <b>{bounced.length}</b>, {total(bounced)}</span>
      </p>
      <div className="mb-2 flex flex-wrap items-end gap-2">
        <select aria-label="Show status" className={input} value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="OPEN">Open</option><option value="FOLLOW">Needs follow-up</option><option value="ALL">All</option>
          {Object.keys(NEXT_STATUS[p.direction]).map((s) => <option key={s} value={s}>{label(s)}</option>)}
        </select>
        <input aria-label="Search" className={input} placeholder="Search party, number or bank" value={search} onChange={(e) => setSearch(e.target.value)} />
        <div className="ml-auto flex items-end gap-2">
          <div className="grid w-36 gap-1">Status date
            <DateInput fieldName="actionDate" value={actionDate} onChange={setActionDate} calendar={p.calendar} hasError={false} onBlurField={() => {}} />
          </div>
          <input aria-label="Status note" list="cheque-notes" className={input} maxLength={200} placeholder="Note or bounce reason" value={note} onChange={(e) => setNote(e.target.value)} />
          <datalist id="cheque-notes">{data.notes.map((n) => <option key={n} value={n} />)}</datalist>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="rpt w-full">
          <thead><tr className="whitespace-nowrap text-left text-slate-500">
            {(received
              ? ["FY", "R.No", "Reference no.", "Cheque issuer name", "I/F", "Bank name", "Cheque no.", "Cheque date", "Party name", "Cheque amount", "Status", "Status date", "Agent", "Other details", ...adHeads, "Due", "Deposit bank", "Voucher"]
              : ["FY", "Voucher no.", "Reference no.", "Date", "Bank", "Type", "Cheque / ref", "Party name", "Payee name", "I/F", "Amount", "Fee", "Status", "Status date", "Agent", "Other details", ...adHeads, "Due"]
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
                {showAd && <><td className="px-2">{r.chequeDate}</td><td className="px-2">{r.statusDate}</td></>}
                <td className={late ? "px-2 text-rose-700" : "px-2"}>{isOpen(r) ? dueText(r.chequeDate, todayLocal()) : ""}</td></>;
              return (
              <Fragment key={r.id}>
                <tr className="whitespace-nowrap border-t border-slate-200">
                  <td className="px-2">{fyOf(r.chequeDate)}</td><td className="px-2">{received ? "" : r.voucherNo}</td><td className="px-2">{r.refNo}</td>
                  {received ? <>
                    <td className="px-2">{r.issuerName}</td><td className="px-2">{holder[r.issuerType]}</td><td className="px-2">{r.drawerBank}</td>
                    <td className="px-2">{r.chequeNumber}</td>{chq}<td className="px-2">{r.party}</td>{money}{state}{tail}<td className="px-2">{r.bank}</td><td className="px-2">{r.voucherNo}</td>
                  </> : <>
                    {chq}<td className="px-2">{r.bank}</td><td className="px-2">{r.instrument === "IPS" ? "IPS" : "Cheque"}</td><td className="px-2">{r.chequeNumber}</td>
                    <td className="px-2">{r.party}</td><td className="px-2">{r.issuerName}</td><td className="px-2">{holder[r.issuerType]}</td>{money}
                    <td className="px-2 text-right tabular-nums">{fmtMinor(minor(r.fee))}</td>{state}{tail}
                  </>}
                  <td className="px-2">
                    <select aria-label={`Change status of cheque ${r.chequeNumber}`} className={input} value="" disabled={busy}
                      onChange={(e) => mark(r, e.target.value as ChequeStatus)}>
                      <option value="">Select</option>
                      {(NEXT_STATUS[p.direction][r.status] ?? []).map((s) => <option key={s} value={s}>{label(s)}</option>)}
                    </select>
                    {r.status === "PENDING" && <button className="ml-2 underline" onClick={() => edit(r)}>Edit</button>}
                    {needsFollowUp(r) && <button className="ml-2 underline" onClick={() => setPanel({ ...blankPanel(r), kind: "follow" })}>Follow up</button>}
                    <button className="ml-2 underline" onClick={() => setPanel({ ...blankPanel(r), kind: "message", text: data.templates[0] ? message(r, data.templates[0].message) : "" })}>Message</button>
                  </td>
                </tr>
                {panel?.id === r.id && (
                  <tr><td colSpan={columns} className="bg-amber-50 px-2 py-2">
                    <div className="flex flex-wrap items-center gap-2">
                      {panel.kind === "bank" && <>
                        <span>Cheque {r.chequeNumber}: {received ? "deposited to" : "paid from"}</span>
                        <select aria-label="Deposit bank" autoFocus className={input} value={panel.bank} disabled={!received} onChange={(e) => setPanel({ ...panel, bank: e.target.value, sub: "" })}>
                          <option value="">Choose bank…</option>{data.banks.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                        </select>
                        {panel.status === "CLEARED" && accountsOf(panel.bank).length > 1 && (
                          <select aria-label="Bank account" className={input} value={panel.sub} onChange={(e) => setPanel({ ...panel, sub: e.target.value })}>
                            <option value="">Choose account…</option>{accountsOf(panel.bank).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                          </select>
                        )}
                        <button className="h-8 rounded bg-slate-800 px-3 text-white disabled:opacity-50" disabled={busy || !panel.bank} onClick={() => send(r, panel.status!, panel.bank, panel.sub)}>Mark {label(panel.status!).toLowerCase()}</button>
                      </>}
                      {panel.kind === "follow" && <>
                        <input aria-label="What the party said" autoFocus list="cheque-responses" className={`${input} w-72`} maxLength={100} placeholder="What the party said" value={panel.response} onChange={(e) => setPanel({ ...panel, response: e.target.value })} />
                        <datalist id="cheque-responses">{data.responses.map((n) => <option key={n} value={n} />)}</datalist>
                        <span>Next call</span>
                        <div className="w-36"><DateInput fieldName="nextDate" value={panel.next} onChange={(v) => setPanel({ ...panel, next: v })} calendar={p.calendar} hasError={false} onBlurField={() => {}} /></div>
                        <button className="h-8 rounded bg-slate-800 px-3 text-white disabled:opacity-50" disabled={busy} onClick={() => saveFollowUp(r)}>Save follow-up</button>
                      </>}
                      {panel.kind === "message" && <>
                        {data.templates.length ? (
                          <select aria-label="Message template" className={input} onChange={(e) => setPanel({ ...panel, text: message(r, data.templates[Number(e.target.value)].message) })}>
                            {data.templates.map((t, i) => <option key={t.name} value={i}>{t.name}</option>)}
                          </select>
                        ) : <span>No templates yet. Add one in Message Template Master, or type here.</span>}
                        <textarea aria-label="Message text" className="w-full rounded border border-slate-300 p-2" rows={3} value={panel.text} onChange={(e) => setPanel({ ...panel, text: e.target.value })} />
                        <span>To: {r.phone || "no phone number on this party"}</span>
                        {waNumber(r.phone) && <a className="underline" target="_blank" rel="noreferrer" href={`https://wa.me/${waNumber(r.phone)}?text=${encodeURIComponent(panel.text)}`}>WhatsApp</a>}
                        <a className="underline" href={`viber://forward?text=${encodeURIComponent(panel.text)}`}>Viber</a>
                        {r.phone && <a className="underline" href={`sms:${r.phone.replace(/[^\d+]/g, "")}?body=${encodeURIComponent(panel.text)}`}>SMS</a>}
                        <button className="underline" onClick={() => void navigator.clipboard.writeText(panel.text)}>Copy</button>
                      </>}
                      <button className="underline" onClick={() => setPanel(null)}>Close</button>
                    </div>
                  </td></tr>
                )}
                {history?.id === r.id && (
                  <tr><td colSpan={columns} className="bg-slate-50 text-slate-600">
                    {history.rows.map((h, i) => <div key={i}>{date(h.eventDate)}: {label(h.status)}{h.note && `, ${h.note}`}</div>)}
                  </td></tr>
                )}
              </Fragment>
              );
            })}
            {!rows.length && <tr><td colSpan={columns} className="py-4 text-slate-500">No cheques match. Add one above or change the filter.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
