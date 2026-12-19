import { useCallback, useEffect, useMemo, useState, type MutableRefObject } from "react";
import { Copy, Eye } from "lucide-react";
import { ApiError, copyMastersApi, type CopyMasterKind, type CopyMasterResult } from "../api";
import { COPY_ORDER, type CopyKind, type ItemStatus } from "../../shared/copyMasters";
import { useDialog } from "../components/Dialog";
import type { CompanyCtx, StatusInfo } from "../types";

// Setup > Copy Master: copy setup masters (chart of accounts, areas, inventory lists, narrations) from one company into another.
// Preview first: it lists what would be created, what the target already has and what conflicts. A copy only ever ADDS records; a record
// the target already has (same name) is never changed. Codes are not copied: new records get the next code from the target's Code Numbering.
// Balances, vouchers, parties and products are not copied.

interface Props {
  companies: CompanyCtx[];
  companyId: number;
  userId: number;
  setStatus: (s: StatusInfo) => void;
  dirtyRef: MutableRefObject<boolean>;
}

const STATUS: Record<ItemStatus, { label: string; cls: string }> = {
  create: { label: "Will be created", cls: "border-emerald-300 bg-emerald-50 text-emerald-800" },
  exists: { label: "Already there", cls: "border-slate-300 bg-slate-50 text-slate-600" },
  conflict: { label: "Conflict", cls: "border-rose-300 bg-rose-50 text-rose-800" },
  skipped: { label: "Skipped", cls: "border-amber-300 bg-amber-50 text-amber-800" },
};
const HINTS = ["Preview first, then Copy"];
const SHOW_ROWS = 200;
const companyLabel = (c: { code: string; name: string }) => `${c.code} — ${c.name}`;

export default function CopyMasterScreen({ companies, companyId, userId, setStatus, dirtyRef }: Props) {
  const dlg = useDialog();
  const others = companies.filter((c) => c.id !== companyId);
  const [kinds, setKinds] = useState<CopyMasterKind[]>([]);
  const [sourceId, setSourceId] = useState<number>(others[0]?.id ?? 0);
  const [targetId, setTargetId] = useState<number>(companyId);
  const [chosen, setChosen] = useState<Set<CopyKind>>(new Set());
  const [includeInactive, setIncludeInactive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ data: CopyMasterResult; done: boolean } | null>(null);
  const [open, setOpen] = useState<CopyKind | null>(null);

  const say = useCallback((message: string, kind: StatusInfo["kind"] = "info") =>
    setStatus({ mode: "view", count: companies.length, shown: companies.length, message, kind, hints: HINTS }), [setStatus, companies.length]);
  useEffect(() => { dirtyRef.current = false; }, [dirtyRef]);
  useEffect(() => {
    copyMastersApi.kinds().then(setKinds).catch((e) => say(e instanceof ApiError ? e.message : "Could not load the list of masters.", "err"));
  }, [say]);
  useEffect(() => { say(companies.length < 2 ? "Copy Master needs at least two companies." : "Choose the companies and the masters, then Preview."); }, [say, companies.length]);

  // Anything that changes what would be copied makes the last preview out of date.
  const touch = <T,>(set: (v: T) => void) => (v: T) => { set(v); setResult(null); };
  const groups = useMemo(() => {
    const out = new Map<string, CopyMasterKind[]>();
    for (const k of kinds) out.set(k.group, [...(out.get(k.group) ?? []), k]);
    return [...out.entries()];
  }, [kinds]);
  const source = companies.find((c) => c.id === sourceId), target = companies.find((c) => c.id === targetId);
  const body = { sourceCompanyId: sourceId, targetCompanyId: targetId, kinds: COPY_ORDER.filter((k) => chosen.has(k)), includeInactive };
  const ready = !!source && !!target && source.id !== target.id && body.kinds.length > 0;
  const toggle = (k: CopyKind) => touch(setChosen)(new Set(chosen.has(k) ? [...chosen].filter((x) => x !== k) : [...chosen, k]));

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try { await fn(); } catch (e) { const m = e instanceof ApiError ? e.message : "Something went wrong."; say(m, "err"); void dlg.error(m); }
    finally { setBusy(false); }
  };
  const preview = () => run(async () => {
    const data = await copyMastersApi.preview(body);
    setResult({ data, done: false });
    const t = data.plan.totals;
    say(t.create ? `${t.create} record(s) would be created.` : "Nothing to create: the target already has these masters.", "info");
  });
  const copy = () => run(async () => {
    if (!result || !source || !target) return;
    const t = result.data.plan.totals;
    const ok = await dlg.confirm(
      `Copy ${t.create} record(s) from ${companyLabel(source)} into ${companyLabel(target)}? Only new records are added, with new codes from ${companyLabel(target)}'s Code Numbering; ${t.exists} already there and ${t.conflict} conflicting record(s) are left as they are.`,
      { title: "Copy masters", confirmLabel: `Copy ${t.create}` },
    );
    if (!ok) return;
    const data = await copyMastersApi.copy({ ...body, userId, expectedFingerprint: result.data.fingerprint });
    setResult({ data, done: true });
    const made = Object.values(data.created ?? {}).reduce((a, b) => a + b, 0);
    say(`Copied ${made} record(s) into ${target.code}.`, "ok");
  });

  if (companies.length < 2) return <div className="p-6 text-[13px] text-slate-600">Copy Master needs at least two companies. Create another company first (Setup → New Company).</div>;

  const totals = result?.data.plan.totals;
  return (
    <div className="flex min-h-0 flex-1 gap-3 p-3">
      <section className="lg-card flex min-w-[320px] flex-[2] flex-col gap-3 overflow-auto p-4" aria-label="What to copy">
        <div className="grid grid-cols-2 gap-3 text-[12px] font-medium text-slate-700">
          <label>Copy from
            <select className="fld mt-1 h-8" value={sourceId} disabled={busy} onChange={(e) => touch(setSourceId)(Number(e.target.value))}>
              {companies.map((c) => <option key={c.id} value={c.id}>{companyLabel(c)}</option>)}
            </select>
          </label>
          <label>Copy into
            <select className="fld mt-1 h-8" value={targetId} disabled={busy} onChange={(e) => touch(setTargetId)(Number(e.target.value))}>
              {companies.map((c) => <option key={c.id} value={c.id}>{companyLabel(c)}</option>)}
            </select>
          </label>
        </div>
        {sourceId === targetId && <p role="alert" className="text-[12px] text-rose-700">Choose two different companies.</p>}

        <div className="flex items-center justify-between text-[12px]">
          <span className="font-semibold uppercase tracking-wide text-slate-500">Masters</span>
          <span className="flex gap-2">
            <button type="button" className="text-cobalt-700 hover:underline" disabled={busy} onClick={() => touch(setChosen)(new Set(kinds.map((k) => k.kind)))}>All</button>
            <button type="button" className="text-cobalt-700 hover:underline" disabled={busy} onClick={() => touch(setChosen)(new Set())}>None</button>
          </span>
        </div>
        {groups.map(([group, list]) => (
          <fieldset key={group} className="space-y-1">
            <legend className="mb-1 text-[12px] font-medium text-slate-700">{group}</legend>
            {list.map((k) => (
              <label key={k.kind} className="flex items-start gap-2 text-[13px]">
                <input type="checkbox" className="mt-1 accent-blue-800" checked={chosen.has(k.kind)} disabled={busy} onChange={() => toggle(k.kind)} />
                <span>{k.label}
                  {(k.needs.length > 0 || k.note) && <span className="block text-[11px] text-slate-500">{[k.needs.length ? `brings its ${k.needs.join(", ")}` : "", k.note ?? ""].filter(Boolean).join(" · ")}</span>}
                </span>
              </label>
            ))}
          </fieldset>
        ))}
        <p className="rounded border border-slate-200 bg-slate-50 px-2 py-1.5 text-[11px] text-slate-600">
          Codes are not copied: each new record gets the next code from the target company's Code Numbering. A record is "already there" when the target has one with the same name.
        </p>
        <label className="flex items-start gap-2 text-[13px]">
          <input type="checkbox" className="mt-1 accent-blue-800" checked={includeInactive} disabled={busy} onChange={(e) => touch(setIncludeInactive)(e.target.checked)} />
          <span>Include inactive records <span className="block text-[11px] text-slate-500">Off: inactive ones are left out, unless a copied record needs them.</span></span>
        </label>

        <div className="mt-auto flex items-center gap-2">
          <button type="button" className="btn" disabled={!ready || busy} onClick={preview}><Eye size={14} /> Preview</button>
          <button type="button" className="btn btn-primary" disabled={!ready || busy || !result || result.done || !totals?.create} onClick={copy}><Copy size={14} /> Copy{totals?.create ? ` ${totals.create}` : ""}</button>
        </div>
      </section>

      <section className="lg-card flex min-w-0 flex-[3] flex-col overflow-auto" aria-label="Preview">
        {!result ? (
          <p className="p-4 text-[13px] text-slate-500">The preview shows what would be created in the target, what it already has, and what conflicts. Nothing is written until you press Copy.</p>
        ) : (
          <>
            <div className="border-b border-slate-200 p-3" aria-live="polite">
              <p className="mb-2 text-[13px] font-semibold text-ink">
                {result.done ? "Copied" : "Preview"}: {companyLabel(result.data.source)} → {companyLabel(result.data.target)}
              </p>
              <div className="flex flex-wrap gap-2 text-[12px]">
                {(Object.keys(STATUS) as ItemStatus[]).map((s) => (
                  <span key={s} className={`rounded border px-2 py-1 ${STATUS[s].cls}`}><b>{totals![s]}</b> {result.done && s === "create" ? "created" : STATUS[s].label.toLowerCase()}</span>
                ))}
                {result.data.plan.warnings > 0 && <span className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-amber-800"><b>{result.data.plan.warnings}</b> warning(s)</span>}
              </div>
              {result.done && <p className="mt-2 text-[12px] text-slate-600">New ledgers are not mapped in GL Setup yet. Open GL Setup in the target company to choose its Cash, Sales and Purchase ledgers.</p>}
            </div>
            <ul className="divide-y divide-slate-100">
              {result.data.plan.kinds.map((k) => {
                const shown = open === k.kind;
                const skippedBits = [k.notCopied.inactive ? `${k.notCopied.inactive} inactive left out` : "", k.notCopied.other ? `${k.notCopied.other} left out (${k.notCopied.otherReason})` : ""].filter(Boolean);
                return (
                  <li key={k.kind}>
                    <button type="button" className="flex w-full items-center gap-3 px-3 py-2 text-left text-[13px] hover:bg-slate-50" aria-expanded={shown} onClick={() => setOpen(shown ? null : k.kind)}>
                      <span className="w-40 font-medium text-ink">{k.label}{!k.chosen && <span className="ml-1 text-[11px] font-normal text-slate-500">(needed)</span>}</span>
                      <span className="text-[12px] text-slate-600">
                        {(Object.keys(STATUS) as ItemStatus[]).filter((s) => k.counts[s]).map((s) => `${k.counts[s]} ${s === "create" && result.done ? "created" : STATUS[s].label.toLowerCase()}`).join(" · ") || "nothing"}
                        {skippedBits.length > 0 && <span className="ml-2 text-slate-400">· {skippedBits.join(" · ")}</span>}
                      </span>
                    </button>
                    {shown && (
                      <div className="max-h-72 overflow-auto bg-slate-50/60 px-3 pb-2">
                        <table className="w-full text-[12px]"><tbody>
                          {k.items.slice(0, SHOW_ROWS).map((i) => (
                            <tr key={i.sourceId} className="align-top">
                              <td className="w-28 py-1 pr-2 font-mono text-slate-700" title={i.newCode ? `New code in the target (source code ${i.code})` : i.targetCode ? "Code in the target" : `Source code ${i.code}`}>
                                {i.newCode ?? i.targetCode ?? <span className="text-slate-400">—</span>}
                                <span className="block text-[10px] text-slate-400">was {i.code}</span>
                              </td>
                              <td className="py-1 pr-2">{i.name}{i.pulled && <span className="ml-1 text-[11px] text-slate-500">(needed)</span>}
                                {(i.reason || i.warnings?.length) && <span className={`block text-[11px] ${i.status === "conflict" ? "text-rose-700" : "text-amber-700"}`}>{[i.reason, ...(i.warnings ?? [])].filter(Boolean).join(" ")}</span>}
                              </td>
                              <td className="w-32 py-1 text-right"><span className={`rounded border px-1.5 py-0.5 text-[11px] ${STATUS[i.status].cls}`}>{STATUS[i.status].label}</span></td>
                            </tr>
                          ))}
                        </tbody></table>
                        {k.items.length > SHOW_ROWS && <p className="py-1 text-[11px] text-slate-500">Showing the first {SHOW_ROWS} of {k.items.length}.</p>}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </section>
    </div>
  );
}
