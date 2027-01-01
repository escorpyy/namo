import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { Bookmark, Columns3, Download, Filter, GripVertical, Info, Layers, Lock, MessageSquare, Pencil, PhoneCall, Plus, RefreshCw, Trash2, X, type LucideIcon } from "lucide-react";
import { chequeApi, type ChequeEventRow, type ChequeList, type ChequeRow } from "../../api";
import { DateInput } from "../../components/DateInput";
import { MasterReferencePicker } from "../../components/MasterReferencePicker";
import { DocHeader, focusStep, formEnterKey } from "../../components/purchase/Bits";
import { useDialog } from "../../components/Dialog";
import { reportFilterError } from "../../components/reports/ReportFilters";
import { Menu, monthRange, monthsOf } from "../reports/PurchaseRegisterScreen";
import { useOnMasterChanged } from "../../lib/masterEvents";
import { adToBs, isValidAd } from "../../lib/nepaliDate";
import { fmtMinor, minor, todayLocal } from "../../lib/ledgerReportLayout";
import { NEXT_STATUS, allowedNext, fillTemplate, waNumber, type ChequeDirection, type ChequeStatus } from "../../../shared/cheque";
import { NEPAL_BANKS } from "../../../shared/nepalBanks";
import type { StatusInfo } from "../../types";
import { useScreenRefresh } from "../../shell/useScreenRefresh";
import {
  FOLLOW_UP, balanceOf, chequeColumns, chequeDimensions, filterCheques, isOpen, layoutCheques, needsFollowUp, sortCheques, stackColumns, sumOf,
  titleCase as label, type ChequeColumn,
} from "../../lib/chequeRegister";
import type { Filters, Sort } from "../../lib/purchaseRegister";
import { moveColumn, orderColumns, readStored, store, withSetup } from "../../lib/purchaseRegisterSetups";
import { ChequeStatusDialog } from "./ChequeStatusDialog";
import { readGroupTotalsPlacement, writeGroupTotalsPlacement, type GroupTotalsPlacement } from "../../lib/reportGroupTotals";

type Props = {
  direction: ChequeDirection; companyId: number; branchId: number | "all"; userId: number; calendar: "BS" | "AD";
  setStatus: (s: StatusInfo) => void; dirtyRef: MutableRefObject<boolean>;
  branchName: string; fyCode: string; fyStart: string; fyEnd: string;
};
type Setup = {
  name: string; period: { from: string; to: string }; filters: Filters; levels: string[]; totalsOnly: boolean; sort: Sort; search: string;
  shown: Record<string, boolean>; columnOrder: string[]; stacked: string[];
};
const DEFAULT_FILTERS: Filters = { status: ["Pending", "Deposited", "Partial"] };
const HINTS = ["F3: Add entry", "↑ ↓: Move", "Enter / F2: Edit", "Ctrl+F: Search", "Ctrl+S: Save", "Esc: Close"];

function IconButton({ icon: Icon, label: name, onClick }: { icon: LucideIcon; label: string; onClick: () => void }) {
  return <button type="button" aria-label={name} title={name} onClick={onClick} className="grid h-7 w-7 place-items-center rounded border border-slate-300 bg-white text-slate-700 hover:border-blue-400 hover:text-blue-700"><Icon size={14} aria-hidden /></button>;
}

const blank = () => ({ partyId: "", bankLedgerId: "", drawerBank: "", chequeNumber: "", chequeDate: "", amount: "", remarks: "", refNo: "", issuerName: "", issuerType: "", agentId: "", instrument: "CHEQUE", fee: "", voucherNumber: "" });
const input = "h-8 rounded border border-slate-300 bg-white px-2 text-[13px]";

export default function ChequeRegisterScreen(p: Props) {
  const received = p.direction === "RECEIVED";
  // Under "All branches" an existing cheque is handled in its own branch; a new one needs a branch chosen first.
  const everyBranch = p.branchId === "all";
  const [data, setData] = useState<ChequeList>({ rows: [], parties: [], banks: [], agents: [], partyBanks: [], settings: [], books: [], notes: [], positions: [], templates: [], responses: [], subAccounts: [], payLedgers: [] });
  const [editId, setEditId] = useState<number | null>(null);
  // The one row whose panel is open: choosing the bank for a status change, a follow-up, or a message.
  const [panel, setPanel] = useState<{ id: number; kind: "follow" | "message"; response: string; next: string; text: string } | null>(null);
  const [changing, setChanging] = useState<{ row: ChequeRow; status: ChequeStatus } | null>(null);
  const [dating, setDating] = useState<{ id: number; value: string } | null>(null);
  const [suggested, setSuggested] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const [notice, setNotice] = useState("");
  const [form, setForm] = useState(blank);
  const [adding, setAdding] = useState(false), [formError, setFormError] = useState("");
  const [period, setPeriod] = useState({ from: "", to: "" }), [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS), [search, setSearch] = useState("");
  const [levels, setLevels] = useState<string[]>([]), [totalsOnly, setTotalsOnly] = useState(false), [sort, setSort] = useState<Sort>(null);
  const [placement, setPlacement] = useState<GroupTotalsPlacement>(() => readGroupTotalsPlacement(p.userId));
  const storeKey = `namo.chequeRegister.${p.direction}`, setupKey = `${storeKey}.setups.${p.companyId}`;
  const [shown, setShown] = useState<Record<string, boolean>>(() => readStored(`${storeKey}.columns`, {}));
  const [columnOrder, setColumnOrder] = useState<string[]>(() => readStored<string[]>(`${storeKey}.columnOrder`, []));
  const [stacked, setStacked] = useState<string[]>(() => readStored<string[]>(`${storeKey}.stacked`, []));
  const [setups, setSetups] = useState<Setup[]>(() => readStored<Setup[]>(setupKey, []));
  const [setupName, setSetupName] = useState(""), [setupError, setSetupError] = useState("");
  const [menu, setMenu] = useState(""), [dimension, setDimension] = useState("status"), [optionSearch, setOptionSearch] = useState(""), [dragged, setDragged] = useState("");
  const dialogRef = useRef<HTMLFormElement>(null);
  const dialog = useDialog();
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

  const today = todayLocal();
  const dimensions = useMemo(() => chequeDimensions(p.direction, p.calendar, today), [p.direction, p.calendar, today]);
  const columns = useMemo(() => {
    const own = chequeColumns(p.direction, p.calendar, today);
    return everyBranch ? [...own, { id: "branch", label: "Branch", kind: "text" as const, value: (r: ChequeRow) => r.branchName }] : own;
  }, [p.direction, p.calendar, today, everyBranch]);
  const [editBranch, setEditBranch] = useState(0);
  const formBranch = p.branchId === "all" ? editBranch : p.branchId;
  const periodError = reportFilterError({ ...period, masters: {} });
  // the number a new cheque will get, shown until the person types their own
  useEffect(() => {
    if (!adding || editId) return;
    chequeApi.voucherNumber({ companyId: p.companyId, branchId: formBranch, date: todayLocal() }).then((x) => setSuggested(x.number)).catch(() => setSuggested(""));
  }, [adding, editId, p.companyId, formBranch]);
  // screen keys, as on the voucher screens
  const keys = useRef({ add: () => {} });
  keys.current.add = () => { if (!adding && !changing) startAdd(); };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (e.key === "F3" || (mod && e.key.toLowerCase() === "n")) { e.preventDefault(); keys.current.add(); }
      else if (mod && e.key.toLowerCase() === "f") { e.preventDefault(); searchRef.current?.focus(); searchRef.current?.select(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const rows = useMemo(() => {
    const found = filterCheques(data.rows, { ...(periodError ? { from: "", to: "" } : period), filters, search, dimensions });
    if (sort) return sortCheques(found, sort, columns);
    return filters.followUp?.includes(FOLLOW_UP) ? found.sort((a, b) => (a.nextFollowUpDate ?? "").localeCompare(b.nextFollowUpDate ?? "")) : found;
  }, [data.rows, period, periodError, filters, search, sort, dimensions, columns]);
  const total = (list: ChequeRow[]) => fmtMinor(list.reduce((n, r) => n + minor(r.amount), 0n));
  const owed = (list: ChequeRow[]) => fmtMinor(list.reduce((n, r) => n + minor(balanceOf(r)), 0n));
  const open = data.rows.filter(isOpen), due = open.filter((r) => r.chequeDate <= today), bounced = data.rows.filter((r) => r.status === "BOUNCED");

  useEffect(() => {
    p.setStatus({ mode: "new", count: data.rows.length, shown: rows.length, message: received ? "Cheques received" : "Cheques issued", kind: "info", hints: HINTS });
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

  async function run(work: () => Promise<unknown>, after?: () => void, fail = setError) {
    setBusy(true); setError(""); setFormError("");
    try { await work(); after?.(); await load(); }
    catch (e) { fail((e as Error).message); }
    finally { setBusy(false); }
  }
  function add(e: React.FormEvent) {
    e.preventDefault();
    if (!form.partyId) return setFormError("Select a party.");
    if (!received && !form.bankLedgerId) return setFormError("Select the bank the cheque is drawn on.");
    if (!isValidAd(form.chequeDate)) return setFormError("Enter a valid cheque date.");
    const body = {
      ...form, partyId: Number(form.partyId), bankLedgerId: form.bankLedgerId ? Number(form.bankLedgerId) : null,
      agentId: form.agentId ? Number(form.agentId) : null,
      companyId: p.companyId, branchId: formBranch, direction: p.direction, userId: p.userId, entryDate: todayLocal(),
    };
    void run(() => (editId ? chequeApi.update(editId, body) : chequeApi.create(body)), reset, setFormError);
  }
  const reset = () => { setForm(blank()); setEditId(null); setAdding(false); setFormError(""); p.dirtyRef.current = false; };
  const startAdd = () => { if (everyBranch) return; setForm(blank()); setEditId(null); setFormError(""); setNotice(""); setAdding(true); };
  const close = async () => {
    if (p.dirtyRef.current && !(await dialog.confirm("Discard what you have typed?", { variant: "danger", confirmLabel: "Discard" }))) return;
    reset();
  };
  useEffect(() => { if (adding) dialogRef.current?.querySelector<HTMLElement>('[data-field="partyId"]')?.focus(); }, [adding]);
  const edit = (r: ChequeRow) => {
    setEditId(r.id); setEditBranch(r.branchId); setError(""); setFormError(""); setAdding(true);
    setForm({
      partyId: String(r.partyId), bankLedgerId: r.bankLedgerId ? String(r.bankLedgerId) : "", drawerBank: r.drawerBank, chequeNumber: r.chequeNumber,
      chequeDate: r.chequeDate, voucherNumber: r.reserved, amount: String(Number(r.amount)), remarks: r.remarks, refNo: r.refNo, issuerName: r.issuerName, issuerType: r.issuerType,
      agentId: r.agentId ? String(r.agentId) : "", instrument: r.instrument, fee: Number(r.fee) ? String(Number(r.fee)) : "",
    });
  };
  const blankPanel = (r: ChequeRow) => ({ id: r.id, response: r.followUp, next: r.nextFollowUpDate ?? "", text: "" });
  const change = (r: ChequeRow, status: ChequeStatus) => { setNotice(""); setError(""); setChanging({ row: r, status }); };
  const saveDate = () => {
    const d = dating; setDating(null);
    if (!d || d.value === data.rows.find((r) => r.id === d.id)?.statusDate) return;
    if (!isValidAd(d.value)) return setError("Enter a valid status date.");
    setNotice("");
    void run(() => chequeApi.setStatusDate(d.id, { companyId: p.companyId, userId: p.userId, date: d.value }));
  };
  const nextOf = (r: ChequeRow) => allowedNext(p.direction, r.status, minor(r.paid), minor(r.amount));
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

  const isShown = (c: ChequeColumn) => shown[c.id] ?? true;
  const ordered = orderColumns(columns, columnOrder);
  const cells = stackColumns(ordered.filter(isShown), stacked);
  const span = cells.length + 1;
  const moneyColumns = columns.filter((c) => c.kind === "money");
  const groupBy = levels.flatMap((id) => dimensions.find((d) => d.id === id) ?? []);
  const summed = totalsOnly && groupBy.length > 0;
  const entries = layoutCheques(rows, { levels: groupBy, totalsOnly: summed, below: placement === "below" && !summed });
  const moneyAt = cells.findIndex((cell) => cell.some((c) => c.kind === "money"));
  const lead = moneyAt > 0 ? moneyAt : Math.max(1, cells.length);
  const totals = (list: ChequeRow[], cell: ChequeColumn[]) => cell.filter((c) => c.kind === "money").map((c) => <div key={c.id}>{sumOf(list, c)}</div>);

  const saveShown = (next: Record<string, boolean>) => { setShown(next); store(`${storeKey}.columns`, next); };
  const saveOrder = (next: string[]) => { setColumnOrder(next); store(`${storeKey}.columnOrder`, next); };
  const saveStacked = (next: string[]) => { setStacked(next); store(`${storeKey}.stacked`, next); };
  const shift = (id: string, target?: string) => { if (target) saveOrder(moveColumn(ordered.map((c) => c.id), id, target)); };
  const saveSetups = (next: Setup[]) => { setSetups(next); setSetupError(store(setupKey, next) ? "" : "This browser would not store it; the setup lasts until you leave this screen."); };
  const saveSetup = (name: string) => {
    if (!name.trim()) return;
    saveSetups(withSetup(setups, { name: name.trim(), period, filters, levels, totalsOnly, sort, search, shown, columnOrder, stacked }));
    setSetupName("");
  };
  const openSetup = (x: Setup) => {
    setPeriod(x.period); setFilters(x.filters); setLevels(x.levels); setTotalsOnly(x.totalsOnly); setSort(x.sort); setSearch(x.search);
    saveShown(x.shown); saveOrder(x.columnOrder); saveStacked(x.stacked); setMenu("");
  };
  const toggleMenu = (name: string) => (on: boolean) => setMenu((current) => on ? name : current === name ? "" : current);

  const current = dimensions.find((d) => d.id === dimension) ?? dimensions[0];
  const ticked = filters[current.id] ?? [];
  const choices = [...new Set([...data.rows.map(current.value), ...ticked])].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const tick = (value: string, on: boolean) => setFilters((f) => ({ ...f, [current.id]: on ? [...ticked, value] : ticked.filter((v) => v !== value) }));
  const setLevel = (at: number, id: string) => setLevels((l) => { const next = l.slice(0, at); if (id) next.push(id); if (at === 0 && l[1] && l[1] !== id && id) next.push(l[1]); return next; });
  const followCount = data.rows.filter((r) => needsFollowUp(r, today)).length;
  const following = filters.followUp?.includes(FOLLOW_UP) ?? false;
  const clickSort = (id: string) => setSort((s) => s?.id !== id ? { id, dir: 1 } : s.dir === 1 ? { id, dir: -1 } : null);

  const months = p.fyStart ? monthsOf(p.fyStart, p.fyEnd, p.calendar) : [];
  const pick = (from: string, to: string) => { setPeriod({ from, to }); setMenu(""); };
  const thisMonth = monthRange(today, p.calendar);
  const lastMonth = monthRange(new Date(Date.parse(thisMonth[0]) - 86_400_000).toISOString().slice(0, 10), p.calendar);
  const periodLabel = period.from || period.to ? `${period.from ? date(period.from) : "Start"} to ${period.to ? date(period.to) : "End"}` : "All dates";

  const exportCsv = () => {
    const quote = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const flat = cells.flat();
    const lines = [flat.map((c) => quote(c.label)).join(","), ...rows.map((r, i) => flat.map((c) => quote(c.kind === "seq" ? i + 1 : c.value(r))).join(","))];
    const url = URL.createObjectURL(new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url; a.download = `${received ? "received" : "issued"}-cheques.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const th = "sticky top-0 z-10 px-2.5 py-2 text-[11.5px] align-bottom";
  const td = "px-2.5 py-1.5 align-top";
  const tag = "inline-flex max-w-xs items-center gap-1 rounded-full border border-blue-200 bg-blue-50 py-0.5 pl-2.5 pr-1 text-[11.5px] text-blue-900";
  const link = "text-blue-700 underline";
  let seq = 0;

  const rowKey = (e: React.KeyboardEvent<HTMLTableRowElement>, r: ChequeRow) => {
    if (e.target !== e.currentTarget) return; // a control inside the row keeps its own keys
    const all = Array.from(e.currentTarget.closest("tbody")!.querySelectorAll<HTMLElement>("tr[data-row]"));
    const at = all.indexOf(e.currentTarget);
    const to = e.key === "ArrowDown" ? at + 1 : e.key === "ArrowUp" ? at - 1 : e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : null;
    if (to !== null) { e.preventDefault(); all[Math.max(0, Math.min(all.length - 1, to))]?.focus(); }
    else if ((e.key === "Enter" || e.key === "F2") && r.status === "PENDING") { e.preventDefault(); edit(r); }
  };
  const rowView = (r: ChequeRow) => {
    const late = isOpen(r) && r.chequeDate <= today;
    const at = ++seq;
    const content = (c: ChequeColumn) => {
      if (c.kind === "seq") return at;
      if (c.id === "status") {
        const next = nextOf(r);
        if (!next.length) return <span className="inline-flex items-center gap-1 font-semibold text-emerald-800" title="Locked. Reverse its voucher in Cash / Bank Voucher to unlock."><Lock size={12} aria-hidden />{c.value(r)}</span>;
        return <select aria-label={`Status of cheque ${r.chequeNumber}`} className="h-7 rounded border border-slate-300 bg-white px-1 text-[12px]" value="" disabled={busy} onChange={(e) => change(r, e.target.value as ChequeStatus)}>
          <option value="">{c.value(r)}</option>
          {next.map((s) => <option key={s} value={s}>{s === "PARTIAL" ? "Part payment" : label(s)}</option>)}
        </select>;
      }
      if (c.id === "statusDate") {
        if (dating?.id === r.id) return <div className="w-32" onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") { e.preventDefault(); saveDate(); } else if (e.key === "Escape") setDating(null); }}
          onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) saveDate(); }} ref={(el) => { if (el && !el.contains(document.activeElement)) el.querySelector("input")?.focus(); }}>
          <DateInput fieldName="inlineStatusDate" value={dating.value} onChange={(value) => setDating({ id: r.id, value })} calendar={p.calendar} hasError={false} onBlurField={() => {}} />
        </div>;
        // the date of a paid cheque is its voucher's date
        if ((r.status === "CLEARED" || r.status === "PARTIAL") && minor(r.paid) > 0n) return c.value(r);
        return <button type="button" className="underline decoration-dotted" title="Change the status date" onClick={() => setDating({ id: r.id, value: r.statusDate })}>{c.value(r)}</button>;
      }
      if (c.kind === "money") return fmtMinor(minor(c.value(r)));
      return <span className={late && (c.id === "chequeDate" || c.id === "due") ? "font-semibold text-rose-700" : ""}>{c.value(r) || "—"}</span>;
    };
    return (
      <Fragment key={r.id}>
        <tr data-row={r.id} tabIndex={0} onKeyDown={(e) => rowKey(e, r)}>
          {cells.map((cell) => <td key={cell[0].id} className={`${td} ${cell[0].kind === "money" ? "text-right tabular-nums" : ""}`}>
            {cell.map((c, i) => <div key={c.id} title={c.label} className={i ? "text-[11.5px] text-slate-500" : ""}>{content(c)}</div>)}
          </td>)}
          <td className={td}>
            <div className="flex items-center gap-1">
              {r.status === "PENDING" && <IconButton icon={Pencil} label="Edit (F2)" onClick={() => edit(r)} />}
              {needsFollowUp(r, today) && <IconButton icon={PhoneCall} label="Follow up" onClick={() => setPanel({ ...blankPanel(r), kind: "follow" })} />}
              <IconButton icon={MessageSquare} label="Message" onClick={() => setPanel({ ...blankPanel(r), kind: "message", text: data.templates[0] ? message(r, data.templates[0].message) : "" })} />
              <button type="button" className="text-[11px] text-slate-500 underline" onClick={() => void toggleHistory(r.id)}>History</button>
            </div>
          </td>
        </tr>
                {panel?.id === r.id && (
                  <tr><td colSpan={span} className="bg-amber-50 px-2 py-2">
                    <div className="flex flex-wrap items-center gap-2">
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
                  <tr><td colSpan={span} className="bg-slate-50 text-slate-600">
                    {history.rows.map((h, i) => <div key={i}>{date(h.eventDate)}: {label(h.status)}{h.note && `, ${h.note}`}</div>)}
                  </td></tr>
                )}
      </Fragment>
    );
  };

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col text-[13px]">
      <DocHeader title={received ? "Received cheques" : "Issued cheques"} branchName={p.branchName} fyCode={p.fyCode}
        pill={<span className="text-slate-400" title="Marking a cheque Cleared makes a draft Cash / Bank Voucher: check it and post it. Bouncing it afterwards deletes the draft or reverses the posted voucher."><Info size={15} aria-label="About clearing cheques" /></span>}
        right={everyBranch ? <span className="text-slate-500">Choose a branch to add a cheque</span> : <button type="button" className="inline-flex h-9 items-center gap-1.5 rounded bg-slate-800 px-3 font-semibold text-white" onClick={startAdd}><Plus size={15} /> Add entry</button>} />
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50 px-5 py-2">
        <Menu label="Period" open={menu === "period"} onToggle={toggleMenu("period")}>
          <label className="block font-medium text-slate-600">From ({p.calendar})<DateInput fieldName="report.from" value={period.from} onChange={(from) => setPeriod((v) => ({ ...v, from }))} calendar={p.calendar} hasError={!!periodError} onBlurField={() => {}} /></label>
          <label className="mt-1 block font-medium text-slate-600">To ({p.calendar})<DateInput fieldName="report.to" value={period.to} onChange={(to) => setPeriod((v) => ({ ...v, to }))} calendar={p.calendar} hasError={!!periodError} onBlurField={() => {}} /></label>
          {periodError ? <p role="alert" className="text-rose-700">{periodError}</p> : null}
          <div className="mt-2 flex flex-wrap gap-2 border-t border-slate-200 pt-2">
            <button type="button" className="text-blue-700" onClick={() => pick("", "")}>All dates</button>
            {p.fyStart && <button type="button" className="text-blue-700" onClick={() => pick(p.fyStart, p.fyEnd)}>Full year</button>}
            <button type="button" className="text-blue-700" onClick={() => pick(...thisMonth)}>This month</button>
            <button type="button" className="text-blue-700" onClick={() => pick(...lastMonth)}>Last month</button>
          </div>
          <div className="mt-1 grid max-h-40 grid-cols-2 gap-x-2 overflow-auto border-t border-slate-200 pt-1">
            {months.map((m) => <button key={m.from} type="button" className="py-0.5 text-left text-blue-700" onClick={() => pick(m.from, m.to)}>{m.label}</button>)}
          </div>
        </Menu>
        <Menu label="Filter" icon={<Filter size={13} />} open={menu === "filter"} onToggle={toggleMenu("filter")} wide>
          <div className="flex gap-2">
            <div className="max-h-80 w-40 shrink-0 overflow-auto border-r border-slate-200 pr-1">
              {dimensions.map((d) => <button key={d.id} type="button" aria-pressed={current.id === d.id} onClick={() => { setDimension(d.id); setOptionSearch(""); }} className={`block w-full rounded px-2 py-1 text-left ${current.id === d.id ? "bg-blue-100 font-semibold text-blue-900" : "hover:bg-slate-100"}`}>{d.label}{filters[d.id]?.length ? ` (${filters[d.id].length})` : ""}</button>)}
            </div>
            <div className="min-w-0 flex-1">
              <input aria-label={`Search ${current.label}`} value={optionSearch} onChange={(e) => setOptionSearch(e.target.value)} placeholder={`Search ${current.label.toLowerCase()}`} className="input mb-1 h-7 w-full text-[12px]" />
              <div className="max-h-72 overflow-auto">
                {choices.filter((v) => v.toLowerCase().includes(optionSearch.trim().toLowerCase())).map((v) => <label key={v} className="flex items-center gap-2 py-0.5"><input type="checkbox" checked={ticked.includes(v)} onChange={(e) => tick(v, e.target.checked)} />{v}</label>)}
                {!choices.length ? <p className="text-slate-500">No cheques yet.</p> : null}
              </div>
              <p className="mt-1 border-t border-slate-200 pt-1 text-[11px] text-slate-500">Nothing ticked means all.</p>
            </div>
          </div>
        </Menu>
        <Menu label="Group by" icon={<Layers size={13} />} open={menu === "group"} onToggle={toggleMenu("group")}>
          {[0, 1].map((at) => <label key={at} className="mb-1 block font-medium text-slate-600">{at === 0 ? "First" : "Then"}
            <select aria-label={at === 0 ? "Group by" : "Then by"} disabled={at === 1 && !levels[0]} value={levels[at] ?? ""} onChange={(e) => setLevel(at, e.target.value)} className="input mt-0.5 h-8 w-full text-[12px]">
              <option value="">None</option>
              {dimensions.filter((d) => at === 0 || d.id !== levels[0]).map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
            </select>
          </label>)}
          <label className="mt-1 flex items-center gap-2"><input type="checkbox" checked={totalsOnly} disabled={!levels.length} onChange={(e) => setTotalsOnly(e.target.checked)} />Totals only (one row per group)</label>
          <fieldset className="mt-2 border-t border-slate-200 pt-2"><legend className="font-medium text-slate-600">Group totals</legend><div className="mt-1 flex gap-3">
            {(["below", "above"] as const).map((v) => <label key={v} className="flex items-center gap-1.5"><input type="radio" name="cheque-group-totals" checked={placement === v} onChange={() => { setPlacement(v); writeGroupTotalsPlacement(p.userId, v); }} />{v === "below" ? "Below each group" : "Above each group"}</label>)}
          </div></fieldset>
        </Menu>
        <Menu label="Columns" icon={<Columns3 size={13} />} open={menu === "columns"} onToggle={toggleMenu("columns")}>
          <div className="mb-1 flex gap-2 border-b border-slate-200 pb-1">
            <button type="button" className="text-blue-700" onClick={() => saveShown({})}>Show all</button>
            <button type="button" className="text-blue-700" onClick={() => { saveShown({}); saveOrder([]); saveStacked([]); }}>Default</button>
          </div>
          <div className="max-h-72 overflow-auto">{ordered.map((c, i) => <div key={c.id} draggable
            onDragStart={(e) => { setDragged(c.id); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", c.id); }}
            onDragOver={(e) => { if (dragged) e.preventDefault(); }} onDrop={(e) => { e.preventDefault(); shift(dragged, c.id); setDragged(""); }} onDragEnd={() => setDragged("")}
            className={`flex cursor-grab items-center gap-2 rounded py-0.5 ${dragged === c.id ? "bg-blue-100" : "hover:bg-slate-100"}`}>
            <button type="button" aria-label={`Move ${c.label}: press up or down arrow`} className="cursor-grab text-slate-400"
              onKeyDown={(e) => { if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); shift(c.id, ordered[i + (e.key === "ArrowUp" ? -1 : 1)]?.id); } }}><GripVertical size={13} /></button>
            <label className="flex flex-1 items-center gap-2"><input type="checkbox" checked={isShown(c)} onChange={(e) => saveShown({ ...shown, [c.id]: e.target.checked })} />{c.label}</label>
            <label className="flex items-center gap-1 text-[11px] text-slate-500" title="Show under the column above, in the same cell"><input type="checkbox" aria-label={`Stack ${c.label}`} checked={stacked.includes(c.id)} disabled={i === 0 || !isShown(c)} onChange={(e) => saveStacked(e.target.checked ? [...stacked, c.id] : stacked.filter((id) => id !== c.id))} />Stack</label>
          </div>)}</div>
          <p className="mt-1 border-t border-slate-200 pt-1 text-[11px] text-slate-500">Drag to reorder. Stack puts a column under the one above it.</p>
        </Menu>
        <Menu label="Setups" icon={<Bookmark size={13} />} open={menu === "setups"} onToggle={toggleMenu("setups")}>
          <div className="max-h-60 overflow-auto">
            {setups.map((x) => <div key={x.name} className="flex items-center gap-1">
              <button type="button" className="min-w-0 flex-1 truncate rounded px-1 py-1 text-left text-blue-700 hover:bg-slate-100" title={`Open ${x.name}`} onClick={() => openSetup(x)}>{x.name}</button>
              <button type="button" aria-label={`Update setup ${x.name}`} className="p-1 text-slate-400 hover:text-blue-700" title="Replace with what is on screen now" onClick={() => saveSetup(x.name)}><RefreshCw size={12} /></button>
              <button type="button" aria-label={`Delete setup ${x.name}`} className="p-1 text-slate-400 hover:text-rose-700" onClick={() => saveSetups(setups.filter((y) => y.name !== x.name))}><Trash2 size={12} /></button>
            </div>)}
            {!setups.length ? <p className="text-slate-500">No saved setups yet.</p> : null}
          </div>
          <form className="mt-1 flex gap-1 border-t border-slate-200 pt-2" onSubmit={(e) => { e.preventDefault(); saveSetup(setupName); }}>
            <input aria-label="Setup name" value={setupName} maxLength={40} onChange={(e) => setSetupName(e.target.value)} placeholder="Setup name" className="input h-7 min-w-0 flex-1 text-[12px]" />
            <button type="submit" className="btn" disabled={!setupName.trim()}>Save</button>
          </form>
          {setupError ? <p role="alert" className="mt-1 text-rose-700">{setupError}</p> : null}
        </Menu>
        <button type="button" className={`btn ${following ? "!border-blue-400 !bg-blue-100" : ""}`} aria-pressed={following} onClick={() => setFilters(following ? DEFAULT_FILTERS : { followUp: [FOLLOW_UP] })}>Follow-up ({followCount})</button>
        <input ref={searchRef} aria-label="Search register" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search party, number, bank, amount" className={`${input} w-64`} />
        <span className="ml-auto flex items-center gap-2">
          <button type="button" className="btn" disabled={!rows.length || !cells.length} onClick={exportCsv}><Download size={13} /> Export</button>
        </span>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-slate-200 px-5 py-1.5 text-[12px] text-slate-600">
        <span className={tag}>{periodLabel}<span className="pr-1.5" /></span>
        {dimensions.filter((d) => filters[d.id]?.length).map((d) => <span key={d.id} className={tag}>
          <span className="truncate" title={filters[d.id].join(", ")}>{d.label}: {filters[d.id].length > 2 ? `${filters[d.id].length} ticked` : filters[d.id].join(", ")}</span>
          <button type="button" aria-label={`Remove ${d.label} filter`} onClick={() => setFilters((f) => ({ ...f, [d.id]: [] }))}><X size={12} /></button>
        </span>)}
        {groupBy.length ? <span className={tag}><span>Grouped: {groupBy.map((d) => d.label).join(" → ")}{summed ? " · totals only" : ""}</span><button type="button" aria-label="Remove grouping" onClick={() => { setLevels([]); setTotalsOnly(false); }}><X size={12} /></button></span> : null}
        {search.trim() ? <span className={tag}><span>Search: {search.trim()}</span><button type="button" aria-label="Clear search" onClick={() => setSearch("")}><X size={12} /></button></span> : null}
        {sort ? <button type="button" className="text-blue-700" onClick={() => setSort(null)}>Reset order</button> : null}
        <span className="ml-auto flex flex-wrap gap-4">
          <span>Shown <b className="tabular-nums text-slate-800">{rows.length}</b>, <b className="tabular-nums text-slate-800">{total(rows)}</b></span>
          <span>Open <b className="tabular-nums text-slate-800">{open.length}</b>, {owed(open)}</span>
          <span>Due <b className="tabular-nums text-slate-800">{due.length}</b>, {owed(due)}</span>
          <span className={bounced.length ? "text-rose-700" : ""}>Bounced <b className="tabular-nums">{bounced.length}</b>, {total(bounced)}</span>
        </span>
      </div>
      {notice && <p role="status" className="mx-5 mt-2 text-emerald-800">{notice}</p>}
      {error && <p role="alert" className="mx-5 mt-2 text-rose-700">{error}</p>}

      <div className="lg-scroll min-h-0 flex-1 overflow-auto px-5 py-3">
        <table className="rpt w-full whitespace-nowrap text-[12.5px]">
          <thead><tr>
            {cells.map((cell) => <th key={cell[0].id} className={th}>
              {cell.map((c) => <div key={c.id}>{c.kind === "seq" ? c.label : <button type="button" className="font-semibold" onClick={() => clickSort(c.id)}>{c.label}{sort?.id === c.id ? sort.dir === 1 ? " ▲" : " ▼" : ""}</button>}</div>)}
            </th>)}
            <th className={th}>Actions</th>
          </tr></thead>
          <tbody>
            {entries.map((e) => {
              if (e.kind === "row") return rowView(e.row);
              const sub = e.kind === "subtotal", withTotals = sub || summed || placement === "above";
              return <tr key={`${e.kind}:${e.key}`} data-tone={sub ? "sub" : `g${Math.min(e.level + 1, 4)}`}>
                <td colSpan={lead} className={td} style={{ paddingLeft: 10 + e.level * 16 }}>{sub ? "Subtotal · " : ""}{e.label} ({e.rows.length})</td>
                {cells.slice(lead).map((cell) => <td key={cell[0].id} className={`${td} text-right tabular-nums`}>{withTotals ? totals(e.rows, cell) : null}</td>)}
                <td className={td} />
              </tr>;
            })}
            {!rows.length && <tr><td colSpan={span} className="py-6 text-center text-slate-500">{data.rows.length ? "Nothing matches. Remove a tag above to see more." : "No cheques yet. Use Add entry."}</td></tr>}
          </tbody>
          {rows.length > 0 && moneyColumns.length > 0 && <tfoot><tr>
            {cells.map((cell, i) => <td key={cell[0].id} className={`sticky bottom-0 ${td} ${cell.some((c) => c.kind === "money") ? "text-right tabular-nums" : ""}`}>{i === 0 ? "Total" : totals(rows, cell)}</td>)}
            <td className="sticky bottom-0" />
          </tr></tfoot>}
        </table>
      </div>

      {changing && (
        <ChequeStatusDialog row={changing.row} status={changing.status} direction={p.direction} data={data} companyId={p.companyId} branchId={changing.row.branchId} userId={p.userId} calendar={p.calendar}
          onClose={() => setChanging(null)} onDone={(text) => { setChanging(null); setNotice(text); void load(); }} />
      )}
      {adding && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-3"
          onKeyDown={(e) => {
            if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); void close(); }
            else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); e.stopPropagation(); dialogRef.current?.requestSubmit(); }
          }}>
          <div role="dialog" aria-modal="true" aria-label={editId ? "Edit cheque" : "Add cheque"} className="flex max-h-full w-full max-w-4xl flex-col rounded-lg bg-white shadow-2xl">
            <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-4 py-2.5">
              <h2 className="text-[15px] font-semibold">{editId ? "Edit" : "Add"} {received ? "received" : "issued"} cheque</h2>
              <button type="button" aria-label="Close" onClick={() => void close()}><X size={16} /></button>
            </div>
            <div className="min-h-0 overflow-auto">
      <form ref={dialogRef} onSubmit={add} onKeyDown={formEnterKey} data-purchase-document className="flex flex-wrap items-end gap-3 p-4">
        <label className="grid gap-1">Voucher no.
          <input className={`${input} w-44 font-mono`} maxLength={30} data-field="voucherNumber" value={form.voucherNumber || (editId ? "" : suggested)} placeholder="Auto" onChange={(e) => set("voucherNumber", e.target.value)} />
        </label>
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
                <div className="flex w-full flex-wrap items-center gap-2 border-t border-slate-200 pt-3">
                  {!received && skipped.length > 0 && <p className="w-full text-slate-600">Skipped cheque leaves of this bank: {skipped.join(", ")}</p>}
                  {!received && position && after !== undefined && (
                    <p className={`w-full ${after < minimum ? "font-semibold text-rose-700" : "text-slate-600"}`}>
                      Ledger balance {rupees(Number(position.balance))}, unposted cheques {rupees(Number(position.pending))}. Free after this cheque: {rupees(after)}
                      {after < minimum && `, below the minimum of ${rupees(minimum)}`}.
                    </p>
                  )}
                  {!received && form.bankLedgerId && !position && minimum > 0 && <p className="w-full text-slate-600">Minimum balance not checked: no open fiscal year covers today.</p>}
                  {formError && <p role="alert" className="w-full text-rose-700">{formError}</p>}
                  <span className="flex-1" />
                  <button type="button" className="h-8 rounded border border-slate-300 px-3" onClick={() => void close()}>Cancel</button>
                  <button data-nav className="h-8 rounded bg-slate-800 px-3 text-white disabled:opacity-50" disabled={busy}>{editId ? "Save changes" : "Add cheque"}</button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
