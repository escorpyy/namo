import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { chequeApi, type ChequeList, type ChequeRow } from "../../api";
import { DateInput } from "../../components/DateInput";
import { formEnterKey } from "../../components/purchase/Bits";
import { fmtMinor, minor, todayLocal } from "../../lib/ledgerReportLayout";
import { isValidAd } from "../../lib/nepaliDate";
import { titleCase } from "../../lib/chequeRegister";
import { type ChequeDirection, type ChequeStatus } from "../../../shared/cheque";

const input = "h-8 w-full rounded border border-slate-300 bg-white px-2 text-[13px]";
const plain = (n: bigint) => `${n / 100n}.${String(n % 100n).padStart(2, "0")}`;

/** Asks what a status change needs: always its date; for a clearing or a part payment, the Cash / Bank Voucher that will be posted. */
export function ChequeStatusDialog(p: {
  row: ChequeRow; status: ChequeStatus; direction: ChequeDirection; data: ChequeList; companyId: number; branchId: number; userId: number;
  calendar: "BS" | "AD"; onClose: () => void; onDone: (notice: string) => void;
}) {
  const { row: r, status } = p;
  const received = p.direction === "RECEIVED", part = status === "PARTIAL", pays = part || status === "CLEARED";
  const balance = minor(r.amount) - minor(r.paid);
  const [date, setDate] = useState(todayLocal);
  const [bank, setBank] = useState(r.bankLedgerId ? String(r.bankLedgerId) : ""), [sub, setSub] = useState("");
  const [amount, setAmount] = useState(""), [instrument, setInstrument] = useState("OTHER");
  const [number, setNumber] = useState(""), [suggested, setSuggested] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);

  // a part payment may come in cash; a clearing always goes through the bank
  const ledgers = part ? p.data.payLedgers : p.data.banks;
  const asksBank = part || status === "DEPOSITED" || (status === "CLEARED" && received);
  const accounts = p.data.subAccounts.filter((x) => String(x.ledgerId) === bank);

  useEffect(() => { form.current?.querySelector<HTMLElement>("input:not([readonly]), select")?.focus(); }, []);
  useEffect(() => {
    if (!pays || !isValidAd(date)) return;
    let current = true;
    chequeApi.voucherNumber({ companyId: p.companyId, branchId: p.branchId, date, chequeId: r.id })
      .then((x) => { if (current) setSuggested(x.number); }).catch(() => {});
    return () => { current = false; };
  }, [pays, date, p.companyId, p.branchId, r.id]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!isValidAd(date)) return setError("Enter a valid status date.");
    if (asksBank && !bank) return setError(part ? "Choose the cash / bank ledger." : "Choose the bank.");
    if (pays && accounts.length > 1 && !sub) return setError("Choose the account.");
    setBusy(true); setError("");
    try {
      const done = await chequeApi.setStatus(r.id, {
        companyId: p.companyId, userId: p.userId, status, date, note, bankLedgerId: bank ? Number(bank) : null, bankSubLedgerId: sub ? Number(sub) : null,
        voucherNumber: number, amount: part ? amount.trim() : "", instrumentType: part ? instrument : "",
      });
      p.onDone(done.notice);
    } catch (x) { setError((x as Error).message); setBusy(false); }
  }

  const title = pays ? `${part ? "Part payment" : "Clear cheque"} ${r.chequeNumber}` : `Cheque ${r.chequeNumber}: mark ${titleCase(status).toLowerCase()}`;
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-3"
      onKeyDown={(e) => {
        if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); p.onClose(); }
        else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); e.stopPropagation(); form.current?.requestSubmit(); }
      }}>
      <div role="dialog" aria-modal="true" aria-label={title} className="flex max-h-full w-full max-w-lg flex-col rounded-lg bg-white shadow-2xl">
        <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-4 py-2.5">
          <h2 className="text-[15px] font-semibold">{title}</h2>
          <button type="button" aria-label="Close" onClick={p.onClose}><X size={16} /></button>
        </div>
        <form ref={form} onSubmit={save} onKeyDown={formEnterKey} data-purchase-document className="grid min-h-0 grid-cols-2 gap-3 overflow-auto p-4">
          {pays && <>
            <p className="col-span-2 rounded bg-slate-100 px-3 py-2">
              Cash / Bank Voucher · {received ? "Receipt from" : "Payment to"} <b>{r.party}</b><br />
              Cheque amount {fmtMinor(minor(r.amount))}{minor(r.paid) > 0n && `, already paid ${fmtMinor(minor(r.paid))}`}, <b>balance {fmtMinor(balance)}</b>
              {!received && status === "CLEARED" && minor(r.fee) > 0n && <>, plus fee {fmtMinor(minor(r.fee))}</>}
            </p>
            <label className="grid gap-1">Voucher no.
              <input className={`${input} font-mono`} maxLength={30} data-field="voucherNumber" value={number || suggested} placeholder="Auto" onChange={(e) => setNumber(e.target.value)} />
            </label>
          </>}
          <div className="grid gap-1">{pays ? "Voucher date" : "Status date"}
            <DateInput fieldName="statusDate" value={date} onChange={setDate} calendar={p.calendar} hasError={false} onBlurField={() => {}} />
          </div>
          {asksBank && <label className="grid gap-1">{part ? (received ? "Received in" : "Paid from") : "Deposit bank"}
            <select className={input} data-field="bankLedgerId" value={bank} onChange={(e) => { setBank(e.target.value); setSub(""); }}>
              <option value="">Choose…</option>{ledgers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </label>}
          {pays && accounts.length > 1 && <label className="grid gap-1">Account
            <select className={input} data-field="bankSubLedgerId" value={sub} onChange={(e) => setSub(e.target.value)}>
              <option value="">Choose account…</option>{accounts.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </label>}
          {part && <>
            <label className="grid gap-1">Amount paid now
              <input className={`${input} text-right`} inputMode="decimal" data-field="amount" value={amount} placeholder={plain(balance > 0n ? balance : 0n)} onChange={(e) => setAmount(e.target.value)} />
            </label>
            <label className="grid gap-1">Mode
              <select className={input} data-field="instrumentType" value={instrument} onChange={(e) => setInstrument(e.target.value)}>
                <option value="OTHER">Cash / other</option><option value="ONLINE_TRANSFER">Online transfer</option><option value="RTGS">RTGS</option><option value="CHEQUE">Cheque</option>
              </select>
            </label>
          </>}
          <label className="col-span-2 grid gap-1">{status === "BOUNCED" ? "Bounce reason" : "Note"}
            <input className={input} list="cheque-notes" maxLength={200} data-field="note" value={note} onChange={(e) => setNote(e.target.value)} />
            <datalist id="cheque-notes">{p.data.notes.map((n) => <option key={n} value={n} />)}</datalist>
          </label>
          {status === "CLEARED" && <p className="col-span-2 text-slate-500">After posting, the cheque is locked.</p>}
          {error && <p role="alert" className="col-span-2 text-rose-700">{error}</p>}
          <div className="col-span-2 flex justify-end gap-2 border-t border-slate-200 pt-3">
            <button type="button" className="h-8 rounded border border-slate-300 px-3" onClick={p.onClose}>Cancel <span className="kbd">Esc</span></button>
            <button data-nav className="h-8 rounded bg-slate-800 px-3 text-white disabled:opacity-50" disabled={busy}>{pays ? "Post voucher" : "Save"} <span className="kbd !text-slate-800">Ctrl+S</span></button>
          </div>
        </form>
      </div>
    </div>
  );
}
