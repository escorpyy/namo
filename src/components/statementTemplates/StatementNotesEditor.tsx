import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, GripVertical, Plus, Trash2 } from "lucide-react";
import type { StatementTemplateDefinition as Def, StatementTemplateNoteDefinition as Note } from "../../api";

type Props = { definition: Def; readOnly: boolean; onChange: (next: Def) => void; onGoToLine: (statement: string, code: string) => void };
type Filter = "referenced" | "all" | "unused";

const money = (v: string) => {
  const n = Number(v || 0);
  return Number.isFinite(n) ? n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : v;
};
const total = (note: Note, period: 0 | 1) => note.ledgers.reduce((sum, ledger) => sum + Number(period ? ledger.previousValue || 0 : ledger.currentValue || 0), 0);
const nextRef = (notes: Note[]) => {
  const used = new Set(notes.map((n) => n.reference.trim().toLowerCase()).filter(Boolean));
  let i = 1;
  while (used.has(String(i))) i++;
  return String(i);
};

export function StatementNotesEditor({ definition, readOnly, onChange, onGoToLine }: Props) {
  const [filter, setFilter] = useState<Filter>("referenced");
  const [open, setOpen] = useState<Record<number, boolean>>({});
  const [dragNote, setDragNote] = useState<number | null>(null);
  const [dragLedger, setDragLedger] = useState<{ note: number; ledger: number } | null>(null);
  const usage = useMemo(() => {
    const map = new Map<string, { statement: string; code: string; label: string }[]>();
    definition.lines.forEach((line) => {
      const ref = line.noteNo?.trim().toLowerCase();
      if (!ref) return;
      const list = map.get(ref) ?? [];
      list.push({ statement: line.statement, code: line.code, label: line.label });
      map.set(ref, list);
    });
    return map;
  }, [definition.lines]);
  const shown = definition.notes.filter((note) => {
    const used = (usage.get(note.reference.trim().toLowerCase()) ?? []).length > 0;
    return filter === "all" || (filter === "referenced" ? !!note.reference.trim() : !used);
  });
  const patchNote = (index: number, patch: Partial<Note>) => onChange({ ...definition, notes: definition.notes.map((note, i) => i === index ? { ...note, ...patch } : note) });
  const addNote = () => {
    const note: Note = { reference: nextRef(definition.notes), title: "New note", sortOrder: definition.notes.length, ledgers: [{ name: "New ledger", currentValue: "0", previousValue: "0", sortOrder: 0 }] };
    onChange({ ...definition, notes: [...definition.notes, note] });
    setOpen((cur) => ({ ...cur, [definition.notes.length]: true }));
  };
  const deleteNote = (index: number) => {
    const note = definition.notes[index];
    const links = usage.get(note.reference.trim().toLowerCase()) ?? [];
    if (links.length) return;
    if (!window.confirm(`Delete “${note.title}”? Its ledgers will also be deleted.`)) return;
    onChange({ ...definition, notes: definition.notes.filter((_, i) => i !== index).map((n, i) => ({ ...n, sortOrder: i })) });
  };
  const addLedger = (index: number) => patchNote(index, { ledgers: [...definition.notes[index].ledgers, { name: "New ledger", currentValue: "0", previousValue: "0", sortOrder: definition.notes[index].ledgers.length }] });
  const deleteLedger = (noteIndex: number, ledgerIndex: number) => {
    const note = definition.notes[noteIndex];
    if (note.ledgers.length <= 1) return;
    patchNote(noteIndex, { ledgers: note.ledgers.filter((_, i) => i !== ledgerIndex).map((l, i) => ({ ...l, sortOrder: i })) });
  };
  const patchLedger = (noteIndex: number, ledgerIndex: number, key: "name" | "currentValue" | "previousValue", value: string) => {
    const note = definition.notes[noteIndex];
    patchNote(noteIndex, { ledgers: note.ledgers.map((ledger, i) => i === ledgerIndex ? { ...ledger, [key]: value } : ledger) });
  };
  const reorderNotes = (from: number, to: number) => {
    if (from === to) return;
    const notes = definition.notes.slice();
    const [moved] = notes.splice(from, 1); notes.splice(to, 0, moved);
    onChange({ ...definition, notes: notes.map((note, index) => ({ ...note, sortOrder: index })) });
  };
  const reorderLedgers = (noteIndex: number, from: number, to: number) => {
    if (from === to) return;
    const note = definition.notes[noteIndex];
    const ledgers = note.ledgers.slice();
    const [moved] = ledgers.splice(from, 1); ledgers.splice(to, 0, moved);
    patchNote(noteIndex, { ledgers: ledgers.map((ledger, index) => ({ ...ledger, sortOrder: index })) });
  };

  return <div className="grid min-h-full gap-3 xl:grid-cols-[minmax(0,1fr)_300px]">
    <section className="space-y-3">
      <div className="rounded border bg-white p-4">
        <input className="w-full border-0 p-0 text-xl font-bold text-slate-900 outline-none" defaultValue="Notes to the Accounts" aria-label="Notes title" readOnly={readOnly} />
        <p className="mt-1 text-sm text-slate-500">Ledgers are the only amounts typed in. Each note total flows to its referenced subgroup or line on the statements.</p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <label className="text-xs font-medium text-slate-600">Show <select className="fld ml-1 h-8 w-auto" value={filter} onChange={(e) => setFilter(e.target.value as Filter)}><option value="referenced">Notes with a reference</option><option value="all">All notes</option><option value="unused">Not linked to a statement</option></select></label>
          <button type="button" className="btn btn-primary" disabled={readOnly} onClick={addNote}><Plus size={14} />Note</button>
          <span className="ml-auto text-xs font-mono text-slate-500">{shown.length} of {definition.notes.length} notes</span>
        </div>
      </div>
      {shown.length ? shown.map((note) => {
        const index = definition.notes.indexOf(note);
        const links = usage.get(note.reference.trim().toLowerCase()) ?? [];
        const isOpen = !!open[index];
        return <section key={`${index}-${note.reference}`} draggable={!readOnly} onDragStart={() => setDragNote(index)} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); if (!readOnly && dragNote != null) reorderNotes(dragNote, index); setDragNote(null); }} className="rounded border bg-white p-3 shadow-sm">
          <div className="flex flex-wrap items-center gap-2">
            {!readOnly && <GripVertical size={16} className="cursor-grab text-slate-400" aria-label="Drag to reorder note" />}
            <input className="fld w-20 font-mono" value={note.reference} placeholder="Ref" maxLength={32} readOnly={readOnly} onChange={(e) => patchNote(index, { reference: e.target.value })} aria-label="Note reference" />
            <input className="fld min-w-[180px] flex-1 font-semibold" value={note.title} maxLength={160} readOnly={readOnly} onChange={(e) => patchNote(index, { title: e.target.value })} aria-label="Note title" />
            <div className="flex gap-4 text-right text-xs tabular-nums text-slate-700"><span>Current<br /><strong>{money(String(total(note, 0)))}</strong></span><span>Previous<br /><strong>{money(String(total(note, 1)))}</strong></span></div>
            <button type="button" className="btn" onClick={() => setOpen((cur) => ({ ...cur, [index]: !isOpen }))} aria-expanded={isOpen}>{isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}Ledgers ({note.ledgers.length})</button>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-slate-500"><span>Used in</span>{links.length ? links.map((link) => <button type="button" key={`${link.statement}-${link.code}`} className="rounded bg-cyan-50 px-2 py-0.5 font-mono font-semibold text-cyan-800" onClick={() => onGoToLine(link.statement, link.code)}>{link.statement} · {link.code}</button>) : <span className="text-rose-600">Not linked to any statement</span>}</div>
          {isOpen && <div className="mt-3 overflow-x-auto rounded border"><table className="w-full min-w-[620px] text-sm"><thead className="bg-slate-50 text-left text-xs text-slate-500"><tr><th className="w-8 p-2" /><th className="p-2">Ledger</th><th className="p-2 text-right">Current period</th><th className="p-2 text-right">Previous period</th><th className="w-10 p-2" /></tr></thead><tbody>{note.ledgers.map((ledger, ledgerIndex) => <tr key={ledgerIndex} draggable={!readOnly} onDragStart={() => setDragLedger({ note: index, ledger: ledgerIndex })} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); if (!readOnly && dragLedger?.note === index) reorderLedgers(index, dragLedger.ledger, ledgerIndex); setDragLedger(null); }} className="border-t"><td className="p-1"><GripVertical size={14} className="text-slate-400" /></td><td className="p-1"><input className="fld" value={ledger.name} readOnly={readOnly} onChange={(e) => patchLedger(index, ledgerIndex, "name", e.target.value)} aria-label="Ledger name" /></td><td className="p-1"><input className="fld text-right tabular-nums" inputMode="decimal" value={ledger.currentValue} readOnly={readOnly} onChange={(e) => patchLedger(index, ledgerIndex, "currentValue", e.target.value)} aria-label="Current period amount" /></td><td className="p-1"><input className="fld text-right tabular-nums" inputMode="decimal" value={ledger.previousValue} readOnly={readOnly} onChange={(e) => patchLedger(index, ledgerIndex, "previousValue", e.target.value)} aria-label="Previous period amount" /></td><td className="p-1"><button type="button" className="icon-btn text-rose-600" disabled={readOnly || note.ledgers.length <= 1} onClick={() => deleteLedger(index, ledgerIndex)} aria-label="Delete ledger"><Trash2 size={14} /></button></td></tr>)}</tbody><tfoot><tr className="border-t font-semibold"><td /><td className="p-2">Total, flows to the statement</td><td className="p-2 text-right tabular-nums">{money(String(total(note, 0)))}</td><td className="p-2 text-right tabular-nums">{money(String(total(note, 1)))}</td><td /></tr></tfoot></table><div className="flex gap-2 border-t p-2"><button type="button" className="btn" disabled={readOnly} onClick={() => addLedger(index)}><Plus size={14} />Ledger</button><button type="button" className="btn btn-danger" disabled={readOnly || links.length > 0} title={links.length ? "Unlink this note from statement lines before deleting it." : "Delete note"} onClick={() => deleteNote(index)}><Trash2 size={14} />Delete note</button></div></div>}
        </section>;
      }) : <div className="rounded border border-dashed bg-white p-10 text-center text-sm text-slate-500">No notes match this filter.</div>}
    </section>
    <aside className="h-fit rounded border bg-slate-50 p-4 xl:sticky xl:top-2"><h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">How the flow works</h3><ul className="mt-2 list-disc space-y-2 pl-4 text-xs leading-5 text-slate-600"><li>Ledgers sit inside a note. The note total is the value shown by its reference.</li><li>Link a statement line by entering the same reference in its Note no. field.</li><li>Each referenced line can show its note usage chip here for quick navigation.</li><li>Notes can be used by P&amp;L, Balance Sheet, Cash Flow, and Changes in Equity.</li><li>Amounts accept plain numbers, commas, and brackets for negatives, such as <code>(1,250.00)</code>.</li><li>A linked note cannot be deleted until its statement lines are unlinked.</li></ul></aside>
  </div>;
}
