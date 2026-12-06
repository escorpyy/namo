// Pure helpers behind the simple "tree + Insert total" statement editor.
// Everything works on the same StatementTemplateDefinition the server already stores,
// so the engine, validation and saved templates stay exactly as they are.
import type {
  StatementAccountType,
  StatementTemplateDefinition as Def,
  StatementTemplateFormulaDefinition as Formula,
  StatementTemplateLineDefinition as Line,
  StatementTemplateMappingDefinition as Mapping,
  StatementTemplateStatement as St,
} from "../api";

export type ChartGroup = { id: number; code: string; name: string; type: StatementAccountType };
export type ChartSubGroup = { id: number; code: string; name: string; groupId: number };
export type ChartLedger = { id: number; code: string; name: string; groupId: number; subgroupId: number | null; type: StatementAccountType };
export type Chart = { groups: ChartGroup[]; subgroups: ChartSubGroup[]; ledgers?: ChartLedger[] };

/** heading = title only; account = picks accounts; rollup = adds up the rows nested under it; total = custom formula; builtin = engine-supplied value */
export type RowKind = "heading" | "account" | "rollup" | "total" | "builtin";
export type TreeRow = { line: Line; depth: number; kind: RowKind };
export type Term = { code: string; sign: 1 | -1 };

/** Statements the simple editor can draw (the engine reports only PL and BS today). */
export const TREE_STATEMENTS: St[] = ["PL", "BS"];
export const SIDE_OF: Record<StatementAccountType, "DEBIT" | "CREDIT"> = { ASSET: "DEBIT", EXPENSE: "DEBIT", LIABILITY: "CREDIT", EQUITY: "CREDIT", REVENUE: "CREDIT" };
export const ALL_TYPES: StatementAccountType[] = ["ASSET", "LIABILITY", "EQUITY", "REVENUE", "EXPENSE"];
/** Account types that belong on each statement. */
export const STATEMENT_TYPES: Record<string, StatementAccountType[]> = { PL: ["REVENUE", "EXPENSE"], BS: ["ASSET", "LIABILITY", "EQUITY"] };
const TYPES_OF = STATEMENT_TYPES;
const STEP = 10;

const bySort = (a: Line, b: Line) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code);
export const linesOf = (def: Def, st: St): Line[] => def.lines.filter((l) => l.statement === st).slice().sort(bySort);
export const childrenOf = (lines: Line[], parent: string | null): Line[] => lines.filter((l) => (l.parentCode ?? null) === parent).sort(bySort);
const formulasOf = (def: Def, st: St, code: string) => def.formulas.filter((f) => f.statement === st && f.lineCode === code).sort((a, b) => a.sortOrder - b.sortOrder);
const mappingsOf = (def: Def, st: St, code: string) => def.mappings.filter((m) => m.statement === st && m.lineCode === code);

/** A computed row with rows nested under it that only adds those rows up. */
function isRollup(def: Def, st: St, line: Line): boolean {
  if (line.lineType !== "COMPUTED") return false;
  const kids = childrenOf(linesOf(def, st), line.code);
  if (!kids.length) return false;
  const kidCodes = new Set(kids.map((k) => k.code));
  return formulasOf(def, st, line.code).every((f) => kidCodes.has(f.termCode));
}

export function kindOf(def: Def, line: Line): RowKind {
  if (line.role === "MASTER_GROUP" || line.role === "ACCOUNT_GROUP") return "heading";
  if (line.role === "SUBGROUP") return "account";
  if (line.role === "ACCOUNT_GROUP_TOTAL" || line.role === "MASTER_GROUP_TOTAL") return "total";
  if (line.lineType === "HEADING") return "heading";
  if (line.lineType === "MAPPED") return "account";
  if (isRollup(def, line.statement, line)) return "rollup";
  if (!formulasOf(def, line.statement, line.code).length && line.role) return "builtin";
  return "total";
}

export function flatten(def: Def, st: St): TreeRow[] {
  const lines = linesOf(def, st);
  const out: TreeRow[] = [];
  const seen = new Set<string>();
  const walk = (parent: string | null, depth: number) => {
    for (const line of childrenOf(lines, parent)) {
      if (seen.has(line.code)) continue;
      seen.add(line.code);
      out.push({ line, depth, kind: kindOf(def, line) });
      walk(line.code, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

/** Tidy one statement: sequential order numbers, roll-up formulas follow their rows, no dangling references. */
export function normalize(def: Def, st: St): Def {
  const own = linesOf(def, st);
  const codes = new Set(own.map((l) => l.code));
  let lines = own.map((l) => (l.parentCode && !codes.has(l.parentCode) ? { ...l, parentCode: null } : l));
  const order = new Map<string, number>();
  for (const parent of new Set(lines.map((l) => l.parentCode ?? null))) childrenOf(lines, parent).forEach((l, i) => order.set(l.code, (i + 1) * STEP));
  lines = lines.map((l) => ({ ...l, sortOrder: order.get(l.code) ?? l.sortOrder }));
  const draft: Def = { ...def, lines: [...def.lines.filter((l) => l.statement !== st), ...lines] };
  const oldFormulas = def.formulas.filter((f) => f.statement === st && codes.has(f.lineCode) && codes.has(f.termCode));
  const formulas: Formula[] = [];
  for (const line of lines) {
    if (line.lineType !== "COMPUTED") continue;
    const kids = childrenOf(lines, line.code);
    if (kids.length && isRollup({ ...draft, formulas: [...def.formulas.filter((f) => f.statement !== st), ...oldFormulas] }, st, line)) {
      kids.filter((k) => k.lineType !== "HEADING").forEach((k, i) => formulas.push({
        statement: st, lineCode: line.code, termCode: k.code, sortOrder: i,
        sign: oldFormulas.find((f) => f.lineCode === line.code && f.termCode === k.code)?.sign ?? 1,
      }));
    } else oldFormulas.filter((f) => f.lineCode === line.code).sort((a, b) => a.sortOrder - b.sortOrder).forEach((f, i) => formulas.push({ ...f, sortOrder: i }));
  }
  const mappedCodes = new Set(lines.filter((l) => l.lineType === "MAPPED").map((l) => l.code));
  return {
    lines: draft.lines,
    formulas: [...def.formulas.filter((f) => f.statement !== st), ...formulas],
    mappings: def.mappings.filter((m) => m.statement !== st || mappedCodes.has(m.lineCode)),
    notes: def.notes,
  };
}

// ---------- codes ----------
const clean = (text: string) => text.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);
export function freshCode(def: Def, st: St, seed: string): string {
  const used = new Set(linesOf(def, st).map((l) => l.code));
  const base = clean(seed) || "ROW";
  if (!used.has(base)) return base;
  let n = 2;
  while (used.has(`${base}_${n}`)) n++;
  return `${base}_${n}`;
}

// ---------- shapes ----------
const blank = (st: St, code: string, label: string, parentCode: string | null): Line => ({
  statement: st, code, label, parentCode, sortOrder: 0, axis: "LINE", lineType: "HEADING", nature: null, role: null, allowedTypes: [], noteNo: null, drillDepth: "NONE", showWhenZero: true,
});
const asHeading = (l: Line, role: string | null = null): Line => ({ ...l, lineType: "HEADING", nature: null, role, allowedTypes: [] });
const asComputed = (l: Line, role: string | null = l.role ?? null): Line => ({ ...l, lineType: "COMPUTED", nature: null, role, allowedTypes: [] });
const asMapped = (l: Line, types: StatementAccountType[], nature: "DEBIT" | "CREDIT", role: string | null = null): Line => ({ ...l, lineType: "MAPPED", nature, role, allowedTypes: types });

/** Place `line` as a child of `parent`, right after `afterCode` when that row is a sibling, else last. */
function place(source: Def, st: St, line: Line, parentCode: string | null, afterCode: string | null): Def {
  // Leaving a roll-up row: that row stops being added into its old parent.
  let def = source;
  const prev = linesOf(source, st).find((l) => l.code === line.code);
  if (prev?.parentCode && prev.parentCode !== parentCode) {
    const oldParent = linesOf(source, st).find((l) => l.code === prev.parentCode);
    if (oldParent && isRollup(source, st, oldParent)) def = { ...source, formulas: source.formulas.filter((f) => !(f.statement === st && f.lineCode === oldParent.code && f.termCode === line.code)) };
  }
  const siblings = childrenOf(linesOf(def, st), parentCode).filter((l) => l.code !== line.code);
  const at = afterCode ? siblings.findIndex((l) => l.code === afterCode) : -1;
  const next = at >= 0 ? [...siblings.slice(0, at + 1), line, ...siblings.slice(at + 1)] : [...siblings, line];
  const orderOf = new Map(next.map((l, i) => [l.code, (i + 1) * STEP - 5]));
  const lines = def.lines.filter((l) => !(l.statement === st && l.code === line.code)).map((l) => (l.statement === st && orderOf.has(l.code) ? { ...l, sortOrder: orderOf.get(l.code)! } : l));
  return normalize({ ...def, lines: [...lines, { ...line, parentCode, statement: st, sortOrder: orderOf.get(line.code)! }] }, st);
}
/** Where a new row should go when added "below" the given row: next to it, under the same parent. */
const slotAfter = (def: Def, st: St, afterCode: string | null): { parentCode: string | null; afterCode: string | null } => {
  const ref = afterCode ? linesOf(def, st).find((l) => l.code === afterCode) : undefined;
  return ref ? { parentCode: ref.parentCode ?? null, afterCode: ref.code } : { parentCode: null, afterCode: null };
};

// ---------- headings, totals ----------
export function addHeading(def: Def, st: St, label: string, afterCode: string | null): { def: Def; code: string } {
  const code = freshCode(def, st, label);
  const slot = slotAfter(def, st, afterCode);
  return { def: place(def, st, blank(st, code, label.trim() || "New section", slot.parentCode), slot.parentCode, slot.afterCode), code };
}

/** Everything a total's formula may use: all value rows, except itself and anything that already depends on it. */
export function availableTerms(def: Def, st: St, forCode: string | null): TreeRow[] {
  const blocked = new Set<string>(forCode ? [forCode] : []);
  if (forCode) {
    let grew = true;
    while (grew) {
      grew = false;
      for (const f of def.formulas) if (f.statement === st && blocked.has(f.termCode) && !blocked.has(f.lineCode)) { blocked.add(f.lineCode); grew = true; }
    }
  }
  return flatten(def, st).filter((r) => r.kind !== "heading" && !blocked.has(r.line.code));
}

export function termsOf(def: Def, st: St, code: string): Term[] {
  return formulasOf(def, st, code).map((f) => ({ code: f.termCode, sign: f.sign }));
}

export function insertTotal(def: Def, st: St, label: string, terms: Term[], afterCode: string | null): { def: Def; code: string } {
  const code = freshCode(def, st, label);
  const slot = slotAfter(def, st, afterCode);
  const line = asComputed(blank(st, code, label.trim() || "Total", slot.parentCode), null);
  const placed = place(def, st, line, slot.parentCode, slot.afterCode);
  return { def: setTerms(placed, st, code, terms), code };
}

/** Replace a total's formula. Terms that would create a loop are dropped. */
export function setTerms(def: Def, st: St, code: string, terms: Term[]): Def {
  const allowed = new Set(availableTerms(def, st, code).map((r) => r.line.code));
  const unique = new Map<string, Term>();
  for (const t of terms) if (allowed.has(t.code) && !unique.has(t.code)) unique.set(t.code, t);
  const rest = def.formulas.filter((f) => !(f.statement === st && f.lineCode === code));
  const formulas = [...unique.values()].map((t, i): Formula => ({ statement: st, lineCode: code, termCode: t.code, sign: t.sign, sortOrder: i }));
  return normalize({ ...def, formulas: [...rest, ...formulas] }, st);
}

/** Text form of a formula, e.g. "Net Sales − Cost of Goods Sold". */
export function formulaText(def: Def, st: St, code: string): string {
  const label = new Map(linesOf(def, st).map((l) => [l.code, l.label]));
  return termsOf(def, st, code).map((t, i) => `${t.sign < 0 ? "− " : i ? "+ " : ""}${label.get(t.code) ?? t.code}`).join(" ");
}

/** Value of a total from already known row values (decimal strings). */
export function evaluateTerms(terms: Term[], values: Record<string, string | null | undefined>): number | null {
  let sum = 0, known = false;
  for (const t of terms) {
    const v = values[t.code];
    if (v === undefined || v === null || v === "") continue;
    known = true;
    sum += t.sign * Number(v);
  }
  return known ? Math.round(sum * 100) / 100 : null;
}

// ---------- editing rows ----------
export function updateRow(def: Def, st: St, code: string, patch: Partial<Pick<Line, "label" | "showWhenZero" | "noteNo" | "drillDepth">>): Def {
  return { ...def, lines: def.lines.map((l) => (l.statement === st && l.code === code ? { ...l, ...patch } : l)) };
}

/** Heading <-> "shows a total". */
export function toggleShowTotal(def: Def, st: St, code: string): Def {
  const line = linesOf(def, st).find((l) => l.code === code);
  if (!line || (line.lineType !== "HEADING" && line.lineType !== "COMPUTED")) return def;
  const next = line.lineType === "HEADING" ? asComputed(line, null) : asHeading(line);
  return normalize({ ...def, lines: def.lines.map((l) => (l.statement === st && l.code === code ? next : l)), formulas: next.lineType === "HEADING" ? def.formulas.filter((f) => !(f.statement === st && f.lineCode === code)) : def.formulas }, st);
}

export function setChildSign(def: Def, st: St, childCode: string, sign: 1 | -1): Def {
  const parent = linesOf(def, st).find((l) => l.code === childCode)?.parentCode;
  if (!parent) return def;
  return { ...def, formulas: def.formulas.map((f) => (f.statement === st && f.lineCode === parent && f.termCode === childCode ? { ...f, sign } : f)) };
}
export const signOfChild = (def: Def, st: St, childCode: string): 1 | -1 => {
  const parent = linesOf(def, st).find((l) => l.code === childCode)?.parentCode;
  return (parent ? formulasOf(def, st, parent).find((f) => f.termCode === childCode)?.sign : undefined) ?? 1;
};

export function moveRow(def: Def, st: St, code: string, dir: -1 | 1): Def {
  const lines = linesOf(def, st);
  const me = lines.find((l) => l.code === code);
  if (!me) return def;
  const sibs = childrenOf(lines, me.parentCode ?? null);
  const i = sibs.findIndex((l) => l.code === code), j = i + dir;
  if (j < 0 || j >= sibs.length) return def;
  const swap = new Map([[sibs[i].code, sibs[j].sortOrder], [sibs[j].code, sibs[i].sortOrder]]);
  return normalize({ ...def, lines: def.lines.map((l) => (l.statement === st && swap.has(l.code) ? { ...l, sortOrder: swap.get(l.code)! } : l)) }, st);
}

/** Move a row beside a target sibling. Used by the visual editor's drag-and-drop affordance. */
export function moveRowTo(def: Def, st: St, code: string, targetCode: string, position: "before" | "after" = "before"): Def {
  const lines = linesOf(def, st);
  const me = lines.find((l) => l.code === code);
  const target = lines.find((l) => l.code === targetCode);
  if (!me || !target || me.code === target.code || (me.parentCode ?? null) !== (target.parentCode ?? null)) return def;
  const siblings = childrenOf(lines, me.parentCode ?? null).filter((l) => l.code !== code);
  const targetIndex = siblings.findIndex((l) => l.code === target.code);
  if (targetIndex < 0) return def;
  const insertAt = position === "after" ? targetIndex + 1 : targetIndex;
  const next = [...siblings.slice(0, insertAt), me, ...siblings.slice(insertAt)];
  const order = new Map(next.map((l, i) => [l.code, (i + 1) * STEP]));
  return normalize({ ...def, lines: def.lines.map((l) => (l.statement === st && order.has(l.code) ? { ...l, sortOrder: order.get(l.code)! } : l)) }, st);
}

/** Can this row be nested under the row just above it? */
export function canIndent(def: Def, st: St, code: string): boolean {
  const lines = linesOf(def, st);
  const me = lines.find((l) => l.code === code);
  if (!me) return false;
  const sibs = childrenOf(lines, me.parentCode ?? null);
  const above = sibs[sibs.findIndex((l) => l.code === code) - 1];
  if (!above) return false;
  const k = kindOf(def, above);
  return k === "heading" || k === "rollup" || (k === "total" && !formulasOf(def, st, above.code).length && !childrenOf(lines, above.code).length);
}
export function indentRow(def: Def, st: St, code: string): Def {
  if (!canIndent(def, st, code)) return def;
  const lines = linesOf(def, st);
  const me = lines.find((l) => l.code === code)!;
  const sibs = childrenOf(lines, me.parentCode ?? null);
  const above = sibs[sibs.findIndex((l) => l.code === code) - 1];
  const lastKid = childrenOf(lines, above.code).slice(-1)[0];
  return place(def, st, me, above.code, lastKid?.code ?? null);
}
export function outdentRow(def: Def, st: St, code: string): Def {
  const lines = linesOf(def, st);
  const me = lines.find((l) => l.code === code);
  const parent = me?.parentCode ? lines.find((l) => l.code === me.parentCode) : undefined;
  if (!me || !parent) return def;
  return place(def, st, me, parent.parentCode ?? null, parent.code);
}

/** Remove one row. Rows nested under it move up a level; formulas that used it lose that term. */
export function removeRow(def: Def, st: St, code: string): Def {
  const lines = linesOf(def, st);
  const me = lines.find((l) => l.code === code);
  if (!me) return def;
  const moved = def.lines.filter((l) => !(l.statement === st && l.code === code)).map((l) => (l.statement === st && l.parentCode === code ? { ...l, parentCode: me.parentCode ?? null } : l));
  return normalize({
    lines: moved,
    formulas: def.formulas.filter((f) => !(f.statement === st && (f.lineCode === code || f.termCode === code))),
    mappings: def.mappings.filter((m) => !(m.statement === st && m.lineCode === code)),
    notes: def.notes,
  }, st);
}

// ---------- accounts ----------
export type Target = { kind: "group" | "subgroup" | "ledger"; id: number };
const targetKey = (kind: Target["kind"], id: number) => `${kind}:${id}`;
const mappingTarget = (m: Mapping): string | null =>
  m.accountGroupId != null ? targetKey("group", m.accountGroupId) : m.accountSubGroupId != null ? targetKey("subgroup", m.accountSubGroupId) : m.generalLedgerId != null ? targetKey("ledger", m.generalLedgerId)
    : m.glSetupRole ? `role:${m.glSetupRole}` : m.accountFlag ? `flag:${m.accountFlag}` : null;

/** target key -> line code that already holds it in this statement */
export function placedTargets(def: Def, st: St): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of def.mappings) if (m.statement === st) { const k = mappingTarget(m); if (k) out.set(k, m.lineCode); }
  return out;
}
export const targetKeyOf = targetKey;

export function targetType(chart: Chart, t: Target): StatementAccountType | undefined {
  if (t.kind === "group") return chart.groups.find((g) => g.id === t.id)?.type;
  if (t.kind === "ledger") return chart.ledgers?.find((l) => l.id === t.id)?.type;
  const sub = chart.subgroups.find((s) => s.id === t.id);
  return sub ? chart.groups.find((g) => g.id === sub.groupId)?.type : undefined;
}
export function targetName(chart: Chart, t: Target): string {
  if (t.kind === "group") return chart.groups.find((g) => g.id === t.id)?.name ?? `Group ${t.id}`;
  if (t.kind === "ledger") { const ledger = chart.ledgers?.find((l) => l.id === t.id); return ledger ? `${ledger.code} — ${ledger.name}` : `Ledger ${t.id}`; }
  const sub = chart.subgroups.find((s) => s.id === t.id);
  return sub ? `${chart.groups.find((g) => g.id === sub.groupId)?.name ?? ""} › ${sub.name}` : `Subgroup ${t.id}`;
}
export function mappingLabel(chart: Chart, m: Mapping): string {
  if (m.accountGroupId != null) return targetName(chart, { kind: "group", id: m.accountGroupId });
  if (m.accountSubGroupId != null) return targetName(chart, { kind: "subgroup", id: m.accountSubGroupId });
  if (m.generalLedgerId != null) return targetName(chart, { kind: "ledger", id: m.generalLedgerId });
  if (m.glSetupRole) return `Automatic: ${m.glSetupRole.replace(/_(PL|BS)$/i, "").replaceAll("_", " ").toLowerCase()}`;
  if (m.accountFlag) return "All cash & bank ledgers";
  return "Account";
}

/** Re-derive sign and allowed account types for an account row from what it holds. */
function reshape(def: Def, st: St, code: string, chart: Chart): Def {
  const ms = mappingsOf(def, st, code);
  const line = linesOf(def, st).find((l) => l.code === code);
  if (!line || line.lineType !== "MAPPED") return def;
  if (ms.some((m) => m.glSetupRole || m.accountFlag)) return def; // built-in rows keep their own shape
  const types = [...new Set(ms.map((m) => (m.accountGroupId != null ? targetType(chart, { kind: "group", id: m.accountGroupId }) : m.accountSubGroupId != null ? targetType(chart, { kind: "subgroup", id: m.accountSubGroupId }) : m.generalLedgerId != null ? targetType(chart, { kind: "ledger", id: m.generalLedgerId }) : undefined)).filter((t): t is StatementAccountType => !!t))];
  if (!types.length) return def;
  return { ...def, lines: def.lines.map((l) => (l.statement === st && l.code === code ? { ...l, nature: SIDE_OF[types[0]], allowedTypes: types } : l)) };
}
const withMapping = (def: Def, st: St, code: string, t: Target): Def => ({
  ...def,
  mappings: [...def.mappings, { statement: st, lineCode: code, sortOrder: mappingsOf(def, st, code).length, ...(t.kind === "group" ? { accountGroupId: t.id } : t.kind === "subgroup" ? { accountSubGroupId: t.id } : { generalLedgerId: t.id }) }],
});

/** New account row holding the chosen groups/subgroups. */
export function addAccountRow(def: Def, st: St, chart: Chart, targets: Target[], afterCode: string | null, label?: string): { def: Def; code: string } | null {
  const free = targets.filter((t) => !placedTargets(def, st).has(targetKey(t.kind, t.id)));
  if (!free.length) return null;
  const name = label?.trim() || (free.length === 1 ? targetName(chart, free[0]).split(" › ").slice(-1)[0] : "Accounts");
  const code = freshCode(def, st, name);
  const slot = slotAfter(def, st, afterCode);
  let next = place(def, st, asMapped(blank(st, code, name, slot.parentCode), [], "DEBIT"), slot.parentCode, slot.afterCode);
  for (const t of free) next = withMapping(next, st, code, t);
  return { def: reshape(next, st, code, chart), code };
}
/** Add more groups/subgroups to an existing account row. */
export function addTargets(def: Def, st: St, chart: Chart, code: string, targets: Target[]): Def {
  const taken = placedTargets(def, st);
  let next = def;
  for (const t of targets) if (!taken.has(targetKey(t.kind, t.id))) { next = withMapping(next, st, code, t); taken.set(targetKey(t.kind, t.id), code); }
  return reshape(next, st, code, chart);
}
export function removeTarget(def: Def, st: St, chart: Chart, code: string, mapping: Mapping): Def {
  const next = { ...def, mappings: def.mappings.filter((m) => m !== mapping) };
  return reshape(next, st, code, chart);
}

// ---------- built-in rows ----------
export type SpecialKey = "OPENING_STOCK" | "CLOSING_STOCK_PL" | "CLOSING_STOCK_BS" | "CASH_BANK" | "PROFIT_FOR_PERIOD";
export type Special = { key: SpecialKey; label: string; hint: string; statements: St[]; defaultSign?: 1 | -1 };
export const SPECIALS: Special[] = [
  { key: "OPENING_STOCK", label: "Opening Stock", hint: "Uses the GL Setup 'Opening Stock P&L' ledger", statements: ["PL"] },
  { key: "CLOSING_STOCK_PL", label: "Closing Stock", hint: "Uses the GL Setup 'Closing Stock P&L' ledger; subtracts from cost by default", statements: ["PL"], defaultSign: -1 },
  { key: "CLOSING_STOCK_BS", label: "Closing Stock (asset)", hint: "Uses the GL Setup 'Closing Stock B/S' ledger", statements: ["BS"] },
  { key: "CASH_BANK", label: "Cash & Bank", hint: "Every ledger flagged as cash or bank", statements: ["BS"] },
  { key: "PROFIT_FOR_PERIOD", label: "Profit for the period", hint: "Carries the P&L result into equity when it is not already inside a ledger", statements: ["BS"] },
];
const specialMapping = (key: SpecialKey): Partial<Mapping> | null =>
  key === "OPENING_STOCK" ? { glSetupRole: "OPENING_STOCK_PL" } : key === "CLOSING_STOCK_PL" ? { glSetupRole: "CLOSING_STOCK_PL" }
    : key === "CLOSING_STOCK_BS" ? { glSetupRole: "CLOSING_STOCK_BS" } : key === "CASH_BANK" ? { accountFlag: "IS_CASH_OR_BANK" } : null;

export function specialInUse(def: Def, st: St, key: SpecialKey): boolean {
  if (key === "PROFIT_FOR_PERIOD") return linesOf(def, st).some((l) => l.role === "PROFIT_FOR_PERIOD");
  const m = specialMapping(key)!;
  return def.mappings.some((x) => x.statement === st && (m.glSetupRole ? x.glSetupRole === m.glSetupRole : x.accountFlag === m.accountFlag));
}

export function addSpecial(def: Def, st: St, key: SpecialKey, afterCode: string | null, intoParent?: string): { def: Def; code: string } | null {
  const spec = SPECIALS.find((s) => s.key === key);
  if (!spec || !spec.statements.includes(st) || specialInUse(def, st, key)) return null;
  const code = freshCode(def, st, key);
  const slot = intoParent !== undefined ? { parentCode: intoParent, afterCode } : slotAfter(def, st, afterCode);
  let line: Line;
  if (key === "PROFIT_FOR_PERIOD") line = { ...asComputed(blank(st, code, spec.label, slot.parentCode), "PROFIT_FOR_PERIOD"), showWhenZero: false };
  else if (key === "CASH_BANK") line = asMapped(blank(st, code, spec.label, slot.parentCode), ["ASSET"], "DEBIT");
  else line = asMapped(blank(st, code, spec.label, slot.parentCode), ALL_TYPES, key === "CLOSING_STOCK_PL" ? "CREDIT" : "DEBIT");
  let next = place(def, st, line, slot.parentCode, slot.afterCode);
  const m = specialMapping(key);
  if (m) next = { ...next, mappings: [...next.mappings, { statement: st, lineCode: code, sortOrder: 0, ...m }] };
  if (spec.defaultSign && slot.parentCode) next = setChildSign(next, st, code, spec.defaultSign);
  return { def: next, code };
}

// ---------- auto build ----------
const sectionsOf = (st: St): { code: string; label: string; types: StatementAccountType[] }[] =>
  st === "PL"
    ? [{ code: "INCOME", label: "Income", types: ["REVENUE"] }, { code: "EXPENSES", label: "Expenses", types: ["EXPENSE"] }]
    : [{ code: "ASSETS", label: "Assets", types: ["ASSET"] }, { code: "LIABILITIES", label: "Liabilities", types: ["LIABILITY"] }, { code: "EQUITY", label: "Equity", types: ["EQUITY"] }];

/**
 * Draw the whole statement from the chart of accounts: sections -> groups -> subgroups.
 * Each group adds up its subgroups; anything not in a listed subgroup lands in "Other".
 * Replaces this statement only.
 */
export function autoBuild(def: Def, st: St, chart: Chart, scope?: { groupIds?: number[]; subgroupIds?: number[]; exactHierarchy?: boolean }): Def {
  if (!TREE_STATEMENTS.includes(st)) return def;
  if (scope?.exactHierarchy) return autoBuildExact(def, st, chart, scope);
  let next: Def = { lines: def.lines.filter((l) => l.statement !== st), formulas: def.formulas.filter((f) => f.statement !== st), mappings: def.mappings.filter((m) => m.statement !== st), notes: def.notes };
  const add = (line: Line, parent: string | null) => { next = place(next, st, line, parent, childrenOf(linesOf(next, st), parent).slice(-1)[0]?.code ?? null); };
  const map = (code: string, t: Target) => { next = withMapping(next, st, code, t); };
  const sections = sectionsOf(st);
  for (const sec of sections) {
    const groups = chart.groups.filter((g) => sec.types.includes(g.type) && (!scope?.groupIds || scope.groupIds.includes(g.id))).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
    if (!groups.length) continue;
    add(asComputed(blank(st, sec.code, sec.label, null), null), null);
    for (const g of groups) {
      const subs = chart.subgroups.filter((s) => s.groupId === g.id && (!scope?.subgroupIds || scope.subgroupIds.includes(s.id))).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
      const gCode = freshCode(next, st, `G_${g.code}`);
      if (!subs.length) {
        add(asMapped(blank(st, gCode, g.name, sec.code), [g.type], SIDE_OF[g.type]), sec.code);
        map(gCode, { kind: "group", id: g.id });
        continue;
      }
      add(asComputed(blank(st, gCode, g.name, sec.code), null), sec.code);
      for (const s of subs) {
        const sCode = freshCode(next, st, `S_${g.code}_${s.code}`);
        add(asMapped(blank(st, sCode, s.name, gCode), [g.type], SIDE_OF[g.type]), gCode);
        map(sCode, { kind: "subgroup", id: s.id });
      }
      const oCode = freshCode(next, st, `O_${g.code}`);
      add({ ...asMapped(blank(st, oCode, `Other ${g.name}`, gCode), [g.type], SIDE_OF[g.type]), showWhenZero: false }, gCode);
      map(oCode, { kind: "group", id: g.id });
    }
  }
  // Rows that only appear when the chart has something in them: hide at zero so the statement stays short.
  next = { ...next, lines: next.lines.map((l) => (l.statement === st && l.lineType !== "HEADING" && !sections.some((s) => s.code === l.code) ? { ...l, showWhenZero: false } : l)) };
  if (st === "PL") {
    const exp = linesOf(next, st).find((l) => l.code === "EXPENSES");
    // Stock ledgers live inside income/expense groups in the chart; pulling them into their own rows keeps closing stock out of income.
    const lastKid = () => childrenOf(linesOf(next, st), "EXPENSES").slice(-1)[0]?.code ?? null;
    if (exp) {
      const opening = addSpecial(next, st, "OPENING_STOCK", lastKid(), "EXPENSES");
      if (opening) next = opening.def;
      const closing = addSpecial(next, st, "CLOSING_STOCK_PL", lastKid(), "EXPENSES");
      if (closing) next = closing.def;
    }
    const income = linesOf(next, st).find((l) => l.code === "INCOME"), expenses = linesOf(next, st).find((l) => l.code === "EXPENSES");
    if (income && expenses) next = insertTotal(next, st, "Net Profit / (Loss)", [{ code: "INCOME", sign: 1 }, { code: "EXPENSES", sign: -1 }], "EXPENSES").def;
  } else {
    const equity = linesOf(next, st).find((l) => l.code === "EQUITY");
    if (equity) { const p = addSpecial(next, st, "PROFIT_FOR_PERIOD", childrenOf(linesOf(next, st), "EQUITY").slice(-1)[0]?.code ?? null, "EQUITY"); if (p) next = p.def; }
    const liab = linesOf(next, st).find((l) => l.code === "LIABILITIES"), eq = linesOf(next, st).find((l) => l.code === "EQUITY");
    if (liab && eq) next = insertTotal(next, st, "Total Equity & Liabilities", [{ code: "LIABILITIES", sign: 1 }, { code: "EQUITY", sign: 1 }], "EQUITY").def;
  }
  return { lines: [...def.lines.filter((l) => l.statement !== st), ...linesOf(next, st)], formulas: [...def.formulas.filter((f) => f.statement !== st), ...next.formulas.filter((f) => f.statement === st)], mappings: [...def.mappings.filter((m) => m.statement !== st), ...next.mappings.filter((m) => m.statement === st)], notes: def.notes };
}

const alphaCode = (index: number) => {
  let n = index + 1, out = "";
  while (n > 0) { n--; out = String.fromCharCode(65 + (n % 26)) + out; n = Math.floor(n / 26); }
  return out;
};

/** Build the exact master -> account group -> subgroup -> totals hierarchy. */
export function autoBuildExact(def: Def, st: St, chart: Chart, scope?: { groupIds?: number[]; subgroupIds?: number[] }): Def {
  let next: Def = { lines: def.lines.filter((l) => l.statement !== st), formulas: def.formulas.filter((f) => f.statement !== st), mappings: def.mappings.filter((m) => m.statement !== st), notes: def.notes };
  const groups = chart.groups.filter((g) => (STATEMENT_TYPES[st] ?? []).includes(g.type) && (!scope?.groupIds || scope.groupIds.includes(g.id))).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
  if (!groups.length) return { ...def, lines: def.lines.filter((l) => l.statement !== st), formulas: def.formulas.filter((f) => f.statement !== st), mappings: def.mappings.filter((m) => m.statement !== st) };
  const add = (line: Line, parent: string | null) => { next = place(next, st, line, parent, childrenOf(linesOf(next, st), parent).slice(-1)[0]?.code ?? null); };
  const map = (code: string, t: Target) => { next = withMapping(next, st, code, t); };
  const masterCode = "AM";
  add(asHeading(blank(st, masterCode, st === "PL" ? "Profit & Loss" : "Balance Sheet", null), "MASTER_GROUP"), null);
  const groupTotals: { code: string; sign: 1 | -1; type: StatementAccountType }[] = [];
  groups.forEach((group, groupIndex) => {
    const prefix = alphaCode(groupIndex), groupCode = `${prefix}1`;
    const subgroups = chart.subgroups.filter((s) => s.groupId === group.id && (!scope?.subgroupIds || scope.subgroupIds.includes(s.id))).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
    add(asHeading(blank(st, groupCode, group.name, masterCode), "ACCOUNT_GROUP"), masterCode);
    const subgroupCodes: string[] = [];
    if (subgroups.length) subgroups.forEach((subgroup, subgroupIndex) => {
      const code = `${groupCode}.${subgroupIndex + 1}`;
      add(asMapped(blank(st, code, subgroup.name, groupCode), [group.type], SIDE_OF[group.type], "SUBGROUP"), groupCode);
      map(code, { kind: "subgroup", id: subgroup.id }); subgroupCodes.push(code);
    });
    if (subgroups.length && !scope?.subgroupIds) {
      // Catches ledgers placed directly under the group. The subgroup rows above win for their own ledgers.
      const code = `${groupCode}.${subgroups.length + 1}`;
      add({ ...asMapped(blank(st, code, `Other ${group.name}`, groupCode), [group.type], SIDE_OF[group.type], "SUBGROUP"), showWhenZero: false }, groupCode);
      map(code, { kind: "group", id: group.id }); subgroupCodes.push(code);
    }
    if (!subgroups.length) {
      const code = `${groupCode}.1`;
      add(asMapped(blank(st, code, group.name, groupCode), [group.type], SIDE_OF[group.type], "SUBGROUP"), groupCode);
      map(code, { kind: "group", id: group.id }); subgroupCodes.push(code);
    }
    const totalCode = `${prefix}T`;
    add(asComputed(blank(st, totalCode, `Total ${group.name}`, groupCode), "ACCOUNT_GROUP_TOTAL"), groupCode);
    next = setTerms(next, st, totalCode, subgroupCodes.map((code) => ({ code, sign: 1 as const })));
    // On the P&L, expenses reduce the result. Each group total is already positive on its natural side.
    groupTotals.push({ code: totalCode, sign: group.type === "EXPENSE" ? -1 : 1, type: group.type });
  });
  const addTotal = (code: string, label: string, role: string, terms: Term[]) => {
    add(asComputed(blank(st, code, label, masterCode), role), masterCode);
    next = setTerms(next, st, code, terms);
  };
  const termsFor = (...types: StatementAccountType[]) => groupTotals.filter((t) => types.includes(t.type)).map(({ code, sign }) => ({ code, sign }));
  if (st === "BS") {
    // A balance sheet has two totals that must agree; adding every group together means nothing.
    const equitySide = termsFor("LIABILITY", "EQUITY");
    // The year's result, when it is not already posted to an equity ledger. Roles are unique across the whole template.
    if (!def.lines.some((l) => l.statement !== st && l.role === "PROFIT_FOR_PERIOD")) {
      add({ ...asComputed(blank(st, "PFP", "Profit / (Loss) for the period", masterCode), "PROFIT_FOR_PERIOD"), showWhenZero: false }, masterCode);
      equitySide.push({ code: "PFP", sign: 1 });
    }
    addTotal("TA", "Total Assets", "TOTAL_ASSETS", termsFor("ASSET"));
    addTotal("TEL", "Total Equity and Liabilities", "TOTAL_EQUITY_AND_LIABILITIES", equitySide);
  } else {
    addTotal("AMT", "Profit / (Loss)", "MASTER_GROUP_TOTAL", termsFor("REVENUE", "EXPENSE"));
  }
  return { lines: [...def.lines.filter((l) => l.statement !== st), ...linesOf(next, st)], formulas: [...def.formulas.filter((f) => f.statement !== st), ...next.formulas.filter((f) => f.statement === st)], mappings: [...def.mappings.filter((m) => m.statement !== st), ...next.mappings.filter((m) => m.statement === st)], notes: def.notes };
}

/** Groups and subgroups of this statement that no row holds yet. */
export function unplacedAccounts(def: Def, st: St, chart: Chart): { group: ChartGroup; subs: ChartSubGroup[]; groupFree: boolean }[] {
  const taken = placedTargets(def, st);
  const types = TYPES_OF[st] ?? [];
  return chart.groups.filter((g) => types.includes(g.type)).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true })).map((group) => {
    const groupHeld = taken.has(targetKey("group", group.id));
    const allSubs = chart.subgroups.filter((s) => s.groupId === group.id);
    const subs = allSubs.filter((s) => !taken.has(targetKey("subgroup", s.id)));
    // A group held as a whole already covers every subgroup that has no row of its own.
    return { group, subs: groupHeld ? [] : subs, groupFree: !groupHeld };
  }).filter((r) => r.groupFree);
}
