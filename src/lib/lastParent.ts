import { matchWhere, type FieldDef, type MasterDef } from "../../shared/masters";
import type { FormState, Row } from "./form";

// A new master starts under the group (parent) used last: create an Account Group, then a New Sub Group already has it.
// Remembered per company while the app is open.
const GROUPS = new Set(["account-groups", "account-sub-groups", "areas", "sub-areas", "product-groups", "product-sub-groups"]);
const last = new Map<string, number>();
const inherits = (def: MasterDef, f: FieldDef) => f.type === "lookup" && (GROUPS.has(f.lookup!) || def.parent?.field === f.name);

/** call after a record is created */
export function rememberCreated(companyId: number, def: MasterDef, rec: Row): void {
  for (const f of def.fields) if (inherits(def, f) && rec[f.name]) last.set(`${companyId}:${f.lookup}`, Number(rec[f.name]));
  last.set(`${companyId}:${def.key}`, rec.id);
}

/** the blank parent fields of a new record, filled; fields are taken in form order, so a sub group is checked against its group */
export function withLastParents(companyId: number, def: MasterDef, form: FormState, rowsOf: (key: string) => Row[]): FormState {
  const out = { ...form };
  for (const f of def.fields) {
    if (!inherits(def, f) || out[f.name]) continue;
    const id = last.get(`${companyId}:${f.lookup}`);
    const row = rowsOf(f.lookup!).find((r) => r.id === id);
    if (!row || row.isActive === false) continue;
    const w = f.lookupWhere;
    // a where with only a field means "same value as this form's field"
    const sameParent = w && !("value" in w) && !("in" in w) && !("notIn" in w);
    if (sameParent ? String(row[w.field] ?? "") !== String(out[w.field] ?? "") : !matchWhere(w, row)) continue;
    out[f.name] = String(row.id);
  }
  // values that follow from the filled field (def.suggest), as if it had been picked by hand
  const sg = def.suggest;
  if (sg && out[sg.from] && out[sg.from] !== form[sg.from]) {
    let id: unknown = out[sg.from];
    let row: Row | undefined;
    for (const hop of sg.hops) {
      row = rowsOf(hop.master).find((r) => String(r.id) === String(id));
      if (!row) return out;
      id = hop.via ? row[hop.via] : null;
    }
    const v = sg.map[String(row![sg.attr])];
    if (v) out[sg.target] = v;
  }
  return out;
}
