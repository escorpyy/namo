import type { StatementEngineLineResult as Row, StatementTemplateNoteDefinition as TypedNote } from "../api";

export type NoteItem = { id: number; code: string; name: string; current: number; previous: number };
export type BuiltNote = { reference: string; title: string; items: NoteItem[]; total: number; previousTotal: number; faceTotal: number };

const flatten = (rows: Row[]): Row[] => rows.flatMap((row) => [row, ...flatten(row.children)]);
const cents = (v: number) => Math.round(v * 100) / 100;

/**
 * Notes worked out from the books: every line with a note number contributes the ledgers under it.
 * `faceTotal` is what the statement itself shows on those lines, so a note on a total row (which has no ledgers of its own) is caught.
 */
export function buildNotes(current: Row[], previous: Row[] = []): BuiltNote[] {
  const notes = new Map<string, BuiltNote & { seen: Map<number, NoteItem> }>();
  const add = (rows: Row[], key: "current" | "previous") => {
    const walk = (list: Row[], above: string[]) => list.forEach((line) => {
      walk(line.children, line.noteNo ? [...above, line.noteNo] : above);
      if (!line.noteNo) return;
      const note = notes.get(line.noteNo) ?? { reference: line.noteNo, title: "", items: [], total: 0, previousTotal: 0, faceTotal: 0, seen: new Map<number, NoteItem>() };
      notes.set(line.noteNo, note);
      if (!note.title.split(" / ").includes(line.label)) note.title = note.title ? `${note.title} / ${line.label}` : line.label;
      // A line under a heading with the same note number is already inside the heading's figure.
      if (key === "current" && !above.includes(line.noteNo)) note.faceTotal += Number(line.amount ?? flatten(line.children).filter((r) => r.ledgers.length).reduce((s, r) => s + Number(r.amount), 0));
      for (const row of flatten([line])) for (const ledger of row.ledgers) {
        const item = note.seen.get(ledger.id) ?? { id: ledger.id, code: ledger.code, name: ledger.name, current: 0, previous: 0 };
        // A ledger sits on one line only, so setting (not adding) keeps nested note numbers from counting it twice.
        item[key] = Number(ledger.amount);
        note.seen.set(ledger.id, item);
      }
    });
    walk(rows, []);
  };
  add(current, "current");
  add(previous, "previous");
  return [...notes.values()]
    .map(({ seen, ...note }) => {
      const items = [...seen.values()].sort((a, b) => a.code.localeCompare(b.code));
      return { ...note, items, total: cents(items.reduce((s, i) => s + i.current, 0)), previousTotal: cents(items.reduce((s, i) => s + i.previous, 0)), faceTotal: cents(note.faceTotal) };
    })
    .filter((note) => note.items.length || note.faceTotal)
    .sort((a, b) => a.reference.localeCompare(b.reference, undefined, { numeric: true }));
}

export type CheckItem = { label: string; ok: boolean; detail: string };

/** What an accountant would tick off before finalising. `cashDifference` is null when it could not be worked out. */
export function finalisationChecks(input: {
  statement: "PL" | "BS"; unmapped: number; balance?: { ok: boolean; message: string }; notes: BuiltNote[]; typed: TypedNote[]; cashDifference: number | null;
}): CheckItem[] {
  const checks: CheckItem[] = [{ label: "Every ledger is on a line", ok: !input.unmapped, detail: input.unmapped ? `${input.unmapped} ledger(s) with a balance are on no line.` : "No unmapped balances." }];
  if (input.statement === "BS") checks.push({ label: "Balance Sheet balances", ok: !!input.balance?.ok, detail: input.balance?.message ?? "Not checked." });
  const offFace = input.notes.filter((n) => Math.abs(n.total - n.faceTotal) >= 0.005);
  checks.push({ label: "Notes agree with the statement", ok: input.notes.length > 0 && !offFace.length, detail: !input.notes.length ? "No line with a note number has an amount, so there are no notes to check." : offFace.length ? `Check note(s) ${offFace.map((n) => n.reference).join(", ")}: the ledgers do not add up to the line.` : `${input.notes.length} note(s) agree.` });
  const typedOff = input.notes.filter((note) => {
    const typed = input.typed.find((t) => t.reference.trim() === note.reference);
    return typed && Math.abs(typed.ledgers.reduce((s, l) => s + Number(l.currentValue || 0), 0) - note.total) >= 0.005;
  });
  if (typedOff.length) checks.push({ label: "Typed notes match the books", ok: false, detail: `Typed amounts differ from the ledgers in note(s) ${typedOff.map((n) => n.reference).join(", ")}.` });
  checks.push({ label: "Cash flow agrees with cash and bank", ok: input.cashDifference !== null && Math.abs(input.cashDifference) < 0.005, detail: input.cashDifference === null ? "Could not be checked." : Math.abs(input.cashDifference) < 0.005 ? "Agrees." : `Difference ${input.cashDifference.toFixed(2)}.` });
  return checks;
}
