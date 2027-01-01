import { useEffect, useState } from "react";
import { registerLinesApi, type RegisterLine, type RegisterLineSource } from "../../api";
import { groupIN } from "../purchase/Bits";

const KEY = "namo.register.showProductLines";

/** The "Show product lines" choice, remembered for the next visit. */
export function useShowProductLines() {
  const [show, setShow] = useState(() => { try { return localStorage.getItem(KEY) === "1"; } catch { return false; } });
  const change = (next: boolean) => { setShow(next); try { localStorage.setItem(KEY, next ? "1" : "0"); } catch { /* remembering it is optional */ } };
  return [show, change] as const;
}

export function ProductLinesToggle({ show, onChange }: { show: boolean; onChange: (next: boolean) => void }) {
  return <label className="flex items-center gap-1.5"><input type="checkbox" checked={show} onChange={(e) => onChange(e.target.checked)} />Show product lines</label>;
}

/** Lines of the documents on screen, keyed "SOURCE:id". Fetched only while the toggle is on. */
export function useProductLines(show: boolean, companyId: number, branchId: number | "all", documents: { source: RegisterLineSource; id: number }[]) {
  const wanted = show ? documents.map((d) => `${d.source}:${d.id}`).join(",") : "";
  const [state, setState] = useState<{ key: string; lines: Record<string, RegisterLine[]>; error: string }>({ key: "", lines: {}, error: "" });
  const key = `${companyId}/${branchId}/${wanted}`;
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    const bySource = new Map<RegisterLineSource, number[]>();
    for (const item of wanted.split(",")) {
      const [source, id] = item.split(":") as [RegisterLineSource, string];
      bySource.set(source, [...(bySource.get(source) ?? []), Number(id)]);
    }
    Promise.all([...bySource].map(async ([source, ids]) => Object.entries(await registerLinesApi.list({ companyId, branchId, source, ids })).map(([id, lines]) => [`${source}:${id}`, lines] as const)))
      .then((parts) => { if (live) setState({ key, lines: Object.fromEntries(parts.flat()), error: "" }); })
      .catch((e: Error) => { if (live) setState({ key, lines: {}, error: e.message || "Could not load product lines." }); });
    return () => { live = false; };
  }, [key, wanted, companyId, branchId]);
  const ready = state.key === key;
  return { lines: ready ? state.lines : {}, loading: !!wanted && !ready, error: ready ? state.error : "" };
}

/** One full-width row under a document, holding its product lines. */
export function ProductLinesRow({ lines, loading, columns }: { lines: RegisterLine[] | undefined; loading: boolean; columns: number }) {
  const cell = "px-2 py-1";
  return <tr data-tone="lines"><td colSpan={columns} className="py-1.5 pl-8 pr-2">
    {!lines?.length ? <span className="text-[11.5px] text-slate-500">{loading ? "Loading product lines…" : "No product lines."}</span> :
      <table className="w-full max-w-4xl text-[11.5px]"><tbody>
        <tr className="font-semibold"><td className={cell}>Code</td><td className={cell}>Product</td><td className={`${cell} text-right`}>Qty</td><td className={cell}>Unit</td><td className={`${cell} text-right`}>Rate</td><td className={`${cell} text-right`}>Amount</td></tr>
        {lines.map((l, i) => <tr key={i}><td className={`${cell} font-mono`}>{l.code}</td><td className={cell}>{l.description}</td><td className={`${cell} text-right tabular-nums`}>{Number(l.qty)}</td><td className={cell}>{l.unit}</td><td className={`${cell} text-right tabular-nums`}>{groupIN(Number(l.rate).toFixed(2))}</td><td className={`${cell} text-right tabular-nums`}>{groupIN(Number(l.amount).toFixed(2))}</td></tr>)}
      </tbody></table>}
  </td></tr>;
}
