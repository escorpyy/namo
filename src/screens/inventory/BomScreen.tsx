import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { Plus, Trash2 } from "lucide-react";
import { bomApi, type BomDoc, type BomProduct, type BomRow } from "../../api";
import { Combobox } from "../../components/Combobox";
import { useDialog } from "../../components/Dialog";

interface Props { companyId: number; userId: number; dirtyRef: MutableRefObject<boolean> }
type Line = { productId: string; qty: string };
type Form = { id: number | null; productId: string; name: string; outputQty: string; isDefault: boolean; isActive: boolean; remarks: string; lines: Line[] };
const blankLine = (): Line => ({ productId: "", qty: "" });
const blank = (): Form => ({ id: null, productId: "", name: "", outputQty: "1", isDefault: false, isActive: true, remarks: "", lines: [blankLine()] });
const toForm = (d: BomDoc): Form => ({
  id: d.id, productId: String(d.productId), name: d.name, outputQty: String(Number(d.outputQty)), isDefault: d.isDefault, isActive: d.isActive,
  remarks: d.remarks ?? "", lines: d.lines.map((l) => ({ productId: String(l.productId), qty: String(Number(l.qty)) })),
});

// Enter goes to the next field (Shift+Enter back). Fields marked data-nav take part, in screen order.
function step(el: HTMLElement, dir: 1 | -1) {
  const all = Array.from(el.closest("form")!.querySelectorAll<HTMLInputElement>("[data-nav] input, input[data-nav]")).filter((x) => !x.disabled);
  all[all.indexOf(el as HTMLInputElement) + dir]?.focus();
}

export default function BomScreen({ companyId, userId, dirtyRef }: Props) {
  const [products, setProducts] = useState<BomProduct[]>([]);
  const [list, setList] = useState<BomRow[]>([]);
  const [form, setForm] = useState<Form>(blank);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const dlg = useDialog();
  useEffect(() => { dirtyRef.current = dirty; });
  const reload = () => bomApi.list(companyId).then(setList, (e) => setError(e.message));
  useEffect(() => { void reload(); bomApi.products(companyId).then(setProducts, (e) => setError(e.message)); }, [companyId]);

  const patch = (p: Partial<Form>) => { setForm((f) => ({ ...f, ...p })); setDirty(true); setError(""); };
  const setLine = (i: number, p: Partial<Line>) => patch({ lines: form.lines.map((l, n) => (n === i ? { ...l, ...p } : l)) });
  const show = (f: Form) => { setForm(f); setDirty(false); setError(""); };
  const open = async (id: number | null) => {
    if (dirty && !(await dlg.confirm("Discard the unsaved changes?", { variant: "danger", confirmLabel: "Discard" }))) return;
    if (id === null) show(blank());
    else bomApi.get(id, companyId).then((d) => show(toForm(d)), (e) => setError(e.message));
  };
  const save = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const { id, lines, ...head } = form;
      const saved = await bomApi.save(id, companyId, {
        ...head, userId, productId: Number(head.productId) || 0,
        lines: lines.filter((l) => l.productId || l.qty).map((l) => ({ productId: Number(l.productId) || 0, qty: l.qty })),
      });
      show(toForm(saved));
      await reload();
    } catch (e) { setError((e as Error).message); }
    setBusy(false);
  };
  const remove = async () => {
    if (form.id === null || !(await dlg.confirm(`Delete BOM "${form.name}"?`, { variant: "danger", confirmLabel: "Delete" }))) return;
    try { await bomApi.remove(form.id, companyId, userId); show(blank()); await reload(); } catch (e) { setError((e as Error).message); }
  };

  const unit = (id: string) => products.find((p) => String(p.id) === id)?.unitCode ?? "";
  const options = (keep: string, skip: Set<string>) => products
    .filter((p) => String(p.id) === keep || (p.isActive && !skip.has(String(p.id))))
    .map((p) => ({ value: String(p.id), label: `${p.code} · ${p.name}` }));
  const used = new Set([form.productId, ...form.lines.map((l) => l.productId)].filter(Boolean));
  const addLine = () => {
    patch({ lines: [...form.lines, blankLine()] });
    setTimeout(() => formRef.current?.querySelector<HTMLInputElement>("tbody tr:last-child input")?.focus());
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && (e.key === "Enter" || e.key.toLowerCase() === "s")) { e.preventDefault(); void save(); return; }
    const el = e.target as HTMLInputElement;
    if (e.key === "Enter" && !e.defaultPrevented && el.tagName === "INPUT") { e.preventDefault(); step(el, e.shiftKey ? -1 : 1); }
  };
  const select = (e: React.FocusEvent<HTMLInputElement>) => e.currentTarget.select();

  return (
    <main className="flex-1 min-w-0 min-h-0 flex flex-col">
      <div className="px-4 pt-3 pb-2 shrink-0">
        <h1 className="text-[22px] font-semibold">Bill of Materials</h1>
        <div className="double-rule mt-1" />
      </div>
      <div className="flex-1 min-h-0 flex gap-4 px-4 pb-4">
        <aside className="w-[260px] shrink-0 overflow-auto border border-slate-300">
          <button type="button" onClick={() => void open(null)} className="w-full flex items-center gap-1 px-2 py-2 border-b border-slate-300 font-medium"><Plus size={14} /> New BOM</button>
          {list.map((r) => (
            <button type="button" key={r.id} onClick={() => void open(r.id)} className={`block w-full text-left px-2 py-1.5 border-b border-slate-200 ${r.id === form.id ? "bg-cobalt-100" : ""}`}>
              <span className="block text-[13px] font-medium">{r.productCode} · {r.productName}</span>
              <span className="block text-[12px] text-slate-500">{r.name} · {Number(r.outputQty)} {r.unitCode} · {r.lineCount} materials{r.isDefault ? " · default" : ""}{r.isActive ? "" : " · inactive"}</span>
            </button>
          ))}
        </aside>
        <form ref={formRef} onSubmit={(e) => e.preventDefault()} onKeyDown={onKeyDown} className="flex-1 min-w-0 overflow-auto">
          {error && <p role="alert" className="mb-2 text-[13px] text-red-700">{error}</p>}
          <div className="grid grid-cols-[minmax(220px,2fr)_minmax(160px,1fr)_140px] gap-3">
            <label className="text-[12px]">Finished product
              <div data-nav><Combobox fieldName="productId" required value={form.productId} options={options(form.productId, used)} onChange={(v) => patch({ productId: v })} onCommit={step} /></div>
            </label>
            <label className="text-[12px]">BOM name
              <input data-nav className="fld" maxLength={100} value={form.name} onFocus={select} onChange={(e) => patch({ name: e.target.value })} />
            </label>
            <label className="text-[12px]">Makes {unit(form.productId)}
              <input data-nav className="fld text-right" inputMode="decimal" value={form.outputQty} onFocus={select} onChange={(e) => patch({ outputQty: e.target.value })} />
            </label>
          </div>
          <div className="flex gap-5 my-3 text-[13px]">
            <label><input type="checkbox" checked={form.isDefault} disabled={!form.isActive} onChange={(e) => patch({ isDefault: e.target.checked })} /> Default BOM</label>
            <label><input type="checkbox" checked={form.isActive} onChange={(e) => patch({ isActive: e.target.checked, isDefault: e.target.checked && form.isDefault })} /> Active</label>
          </div>
          <table className="w-full text-[13px]">
            <thead><tr className="text-left border-b border-slate-300"><th>Raw material</th><th className="w-[130px] text-right">Quantity</th><th className="w-[70px] pl-2">Unit</th><th className="w-[40px]" /></tr></thead>
            <tbody>
              {form.lines.map((l, i) => (
                <tr key={i}>
                  <td><div data-nav><Combobox fieldName={`line-${i}`} value={l.productId} options={options(l.productId, used)} onChange={(v) => setLine(i, { productId: v })} onCommit={step} /></div></td>
                  <td><input data-nav aria-label={`Quantity, line ${i + 1}`} className="fld text-right" inputMode="decimal" value={l.qty} onFocus={select} onChange={(e) => setLine(i, { qty: e.target.value })}
                    onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey && i === form.lines.length - 1 && l.productId) { e.preventDefault(); addLine(); } }} /></td>
                  <td className="pl-2">{unit(l.productId)}</td>
                  <td><button type="button" aria-label={`Remove line ${i + 1}`} disabled={form.lines.length === 1} onClick={() => patch({ lines: form.lines.filter((_, n) => n !== i) })}><Trash2 size={14} /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
          <button type="button" onClick={addLine} className="mt-2 text-[13px] text-cobalt-700">+ Add material</button>
          <label className="block mt-3 text-[12px]">Remarks
            <input data-nav className="fld" maxLength={1024} value={form.remarks} onFocus={select} onChange={(e) => patch({ remarks: e.target.value })} />
          </label>
          <div className="mt-3 flex gap-2">
            <button type="button" disabled={busy} onClick={() => void save()} className="px-4 py-1.5 bg-cobalt-700 text-white">Save (Ctrl+S)</button>
            {form.id !== null && <button type="button" onClick={() => void remove()} className="px-4 py-1.5 border border-red-300 text-red-700">Delete</button>}
          </div>
        </form>
      </div>
    </main>
  );
}
