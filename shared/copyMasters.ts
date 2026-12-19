// Copy Master: copy setup masters from one company into another (shared by the server and the screen).
// `planCopy` is a pure function over plain rows, so every rule below is unit tested without a database. It never writes anything: the server
// loads the rows, asks for a plan, and (for a real copy) inserts the "create" items in order inside one transaction.
//
// Rules (see "Copy Master" in plan.md):
//  - Codes are NOT copied. Every new record gets a fresh code from the TARGET company's Code Numbering rule (shared/codeRules.ts), so the
//    target's numbering stays its own. Because of that, "the same record" means the same name (and, where names repeat, the same group / parent).
//  - Create-only. A matching target record is never changed: identical = "exists", differing = "conflict" (skipped).
//  - What a chosen master needs is pulled in (a ledger needs its Account Group, Sub Group and parent ledger); soft links (Sub Area, Agent)
//    are matched in the target and left blank, with a warning, when the target has none.
//  - Customer / vendor ledgers belong to the Party screen and are not copied.

import { codeMax, codeSpec, nextCode, prefixOf } from "./codeRules";

export type CopyKind =
  | "account-groups" | "account-sub-groups" | "general-ledger"
  | "areas" | "sub-areas" | "agents"
  | "product-groups" | "product-sub-groups" | "product-units" | "stock-categories" | "locations"
  | "narrations";

export type Row = Record<string, any>;

interface LinkSpec {
  column: string;
  kind: CopyKind;
  label: string;
  // pull: the linked record must exist in the target, so it is copied along (or matched). soft: matched by name if present, else left blank.
  how: "pull" | "soft";
  required?: boolean;
  // The record only exists inside this parent (no company column): its code is unique within the parent, and the target parent decides where it goes.
  scope?: boolean;
}

export interface KindSpec {
  kind: CopyKind;
  label: string;
  singular: string;
  group: "Accounts" | "Areas and agents" | "Inventory" | "General";
  /** Columns copied as they are (never the code, ids, company, timestamps or links). */
  columns: string[];
  links: LinkSpec[];
  /** Same-table parent column (ledger parent, location parent). */
  selfParent?: string;
  /** The column that says two records are the same thing (their name), compared without case. */
  match: string;
  /** Link columns that are part of the identity too, for masters whose names repeat (a ledger name is only unique within its group). */
  keyLinks: string[];
  /** Other columns the database keeps unique (within the company / parent), besides the match column. */
  unique: string[];
  /** Columns that must also be equal for a matching record to count as the same; if not, it is a conflict. */
  same: string[];
  /** Rows this filter rejects are not copied (with the reason). */
  accept?: (row: Row) => boolean;
  acceptReason?: string;
  /** The text shown next to the code. */
  name: (row: Row) => string;
}

export const COPY_SPECS: KindSpec[] = [
  {
    kind: "account-groups", label: "Account Groups", singular: "Account Group", group: "Accounts",
    columns: ["description", "type", "cashFlowClass", "isActive"], links: [],
    match: "description", keyLinks: [], unique: [], same: ["type", "cashFlowClass", "isActive"], name: (r) => r.description,
  },
  {
    kind: "account-sub-groups", label: "Account Sub Groups", singular: "Account Sub Group", group: "Accounts",
    columns: ["description", "cashFlowClass", "isActive"],
    links: [{ column: "accountGroupId", kind: "account-groups", label: "Account Group", how: "pull", required: true, scope: true }],
    match: "description", keyLinks: [], unique: [], same: ["cashFlowClass", "isActive"], name: (r) => r.description,
  },
  {
    kind: "general-ledger", label: "General Ledgers", singular: "General Ledger", group: "Accounts",
    columns: ["name", "normalBalance", "glType", "isCashOrBank", "cashFlowClass", "postsToCashBook", "requiresSubLedger", "allowDocAdjust", "isActive"],
    links: [
      { column: "accountGroupId", kind: "account-groups", label: "Account Group", how: "pull", required: true },
      { column: "accountSubGroupId", kind: "account-sub-groups", label: "Sub Group", how: "pull" },
      { column: "subAreaId", kind: "sub-areas", label: "Sub Area", how: "soft" },
      { column: "agentId", kind: "agents", label: "Agent", how: "soft" },
    ],
    selfParent: "parentId", match: "name", keyLinks: ["accountGroupId", "parentId"], unique: [],
    same: ["normalBalance", "glType", "isCashOrBank", "cashFlowClass", "postsToCashBook", "requiresSubLedger", "allowDocAdjust", "isActive"],
    accept: (r) => r.glType === "OTHER", acceptReason: "customer / vendor ledgers belong to the Party screen",
    name: (r) => r.name,
  },
  {
    kind: "areas", label: "Areas", singular: "Area", group: "Areas and agents",
    columns: ["name", "shortName", "isActive"], links: [],
    match: "name", keyLinks: [], unique: ["shortName"], same: ["shortName", "isActive"], name: (r) => r.name,
  },
  {
    kind: "sub-areas", label: "Sub Areas", singular: "Sub Area", group: "Areas and agents",
    columns: ["name", "shortName", "isActive"],
    links: [{ column: "areaId", kind: "areas", label: "Area", how: "pull", required: true, scope: true }],
    match: "name", keyLinks: [], unique: ["shortName"], same: ["shortName", "isActive"], name: (r) => r.name,
  },
  {
    kind: "agents", label: "Agents", singular: "Agent", group: "Areas and agents",
    columns: ["name", "phone", "isActive"], links: [], match: "name", keyLinks: [], unique: [], same: ["phone", "isActive"], name: (r) => r.name,
  },
  {
    kind: "product-groups", label: "Product Groups", singular: "Product Group", group: "Inventory",
    columns: ["name", "isActive"], links: [], match: "name", keyLinks: [], unique: [], same: ["isActive"], name: (r) => r.name,
  },
  {
    kind: "product-sub-groups", label: "Product Sub Groups", singular: "Product Sub Group", group: "Inventory",
    columns: ["name", "isActive"],
    links: [{ column: "productGroupId", kind: "product-groups", label: "Product Group", how: "pull", required: true, scope: true }],
    match: "name", keyLinks: [], unique: [], same: ["isActive"], name: (r) => r.name,
  },
  {
    kind: "product-units", label: "Units", singular: "Unit", group: "Inventory",
    columns: ["name", "description", "decimalPlaces", "isActive"], links: [],
    match: "name", keyLinks: [], unique: [], same: ["description", "decimalPlaces", "isActive"], name: (r) => r.name,
  },
  {
    kind: "stock-categories", label: "Stock Categories", singular: "Stock Category", group: "Inventory",
    columns: ["name", "isActive"], links: [], match: "name", keyLinks: [], unique: [], same: ["isActive"], name: (r) => r.name,
  },
  {
    kind: "locations", label: "Locations", singular: "Location", group: "Inventory",
    columns: ["name", "isActive"], links: [], selfParent: "parentId", match: "name", keyLinks: ["parentId"], unique: [], same: ["isActive"], name: (r) => r.name,
  },
  {
    kind: "narrations", label: "Narrations", singular: "Narration", group: "General",
    columns: ["narration", "isActive"], links: [], match: "narration", keyLinks: [], unique: [], same: ["isActive"],
    name: (r) => (String(r.narration).length > 60 ? `${String(r.narration).slice(0, 57)}...` : r.narration),
  },
];

export const COPY_KINDS = COPY_SPECS.map((s) => s.kind);
// Dependency order (a record is planned and created after everything it links to); ties keep the order above.
const ORDER: CopyKind[] = (() => {
  const out: CopyKind[] = [];
  const visit = (k: CopyKind) => {
    if (out.includes(k)) return;
    for (const l of COPY_SPECS.find((s) => s.kind === k)!.links) visit(l.kind);
    out.push(k);
  };
  COPY_KINDS.forEach(visit);
  return out;
})();
export const COPY_ORDER = ORDER;
export const specOf = (kind: CopyKind): KindSpec => COPY_SPECS.find((s) => s.kind === kind)!;
export const isCopyKind = (v: unknown): v is CopyKind => typeof v === "string" && COPY_KINDS.includes(v as CopyKind);

/** The most records one copy may create (a guard against copying by mistake from a huge company). */
export const MAX_COPY_ROWS = 20_000;

export type ItemStatus = "create" | "exists" | "conflict" | "skipped";
/** A foreign key that is not known yet: the record it points to is created by the same copy. */
export interface PendingRef { ref: string }
export const refKey = (kind: CopyKind, sourceId: number) => `${kind}#${sourceId}`;

export interface PlanItem {
  sourceId: number;
  /** The code in the SOURCE company. Codes are not copied. */
  code: string;
  /** For "create": the code the new record gets in the target, from the target's own numbering. */
  newCode?: string;
  /** For "exists": the code of the matching record in the target. */
  targetCode?: string;
  name: string;
  status: ItemStatus;
  reason?: string;
  /** Copied only because another chosen record needs it. */
  pulled?: boolean;
  warnings?: string[];
  targetId?: number;
  /** For "create": the column values, links as a target id or a PendingRef. Not sent to the screen. */
  values?: Row;
  /** For "create": how deep in the same-table hierarchy (parents are created first). */
  depth?: number;
}

export interface KindPlan {
  kind: CopyKind;
  label: string;
  chosen: boolean;
  items: PlanItem[];
  counts: Record<ItemStatus, number>;
  /** Source records left out before planning. */
  notCopied: { inactive: number; other: number; otherReason?: string };
}

export interface CopyPlan {
  kinds: KindPlan[];
  totals: Record<ItemStatus, number>;
  warnings: number;
}

export interface PlanInput {
  kinds: CopyKind[];
  source: Partial<Record<CopyKind, Row[]>>;
  target: Partial<Record<CopyKind, Row[]>>;
  includeInactive?: boolean;
  maxRows?: number;
  /** The target company's Code Numbering template per master; the built-in one is used for any not given (and for a Manual rule). */
  templates?: Partial<Record<CopyKind, string>>;
}

/** Every master a copy of these kinds reads: the kinds themselves plus whatever they link to. */
export function closureOf(kinds: CopyKind[]): CopyKind[] {
  const out = new Set<CopyKind>();
  const visit = (k: CopyKind) => {
    if (out.has(k)) return;
    out.add(k);
    for (const l of specOf(k).links) visit(l.kind);
  };
  kinds.forEach(visit);
  return ORDER.filter((k) => out.has(k));
}

const norm = (v: unknown) => (typeof v === "string" ? v.trim().toLowerCase() : v ?? null);
const show = (v: unknown) => (v == null || v === "" ? "(blank)" : String(v));
const code = (r: Row) => String(r.code ?? "").trim();
const COLUMN_LABELS: Record<string, string> = {
  description: "description", type: "type", name: "name", normalBalance: "normal balance", glType: "GL type", isCashOrBank: "cash / bank flag",
  postsToCashBook: "cash book flag", requiresSubLedger: "sub ledger flag", allowDocAdjust: "doc adjust flag", shortName: "short name",
  decimalPlaces: "decimal places", narration: "narration", accountGroupId: "account group", accountSubGroupId: "sub group", parentId: "parent",
  areaId: "area", productGroupId: "product group",
};
const label = (c: string) => COLUMN_LABELS[c] ?? c;

type Mapped =
  | { state: "target"; id: number; code: string }
  | { state: "new"; key: string; code: string }
  | { state: "blocked"; why: string };

export function planCopy(input: PlanInput): CopyPlan {
  const chosen = new Set(input.kinds);
  const kinds = closureOf(input.kinds);
  const rowsOf = (side: "source" | "target", k: CopyKind): Row[] => input[side][k] ?? [];
  const includeInactive = !!input.includeInactive;
  const sourceById = new Map<CopyKind, Map<number, Row>>();
  for (const k of kinds) sourceById.set(k, new Map(rowsOf("source", k).map((r) => [r.id as number, r])));

  // 1. Which source records take part: the chosen kinds' own rows, then whatever they need, until nothing more is needed.
  const included = new Map<CopyKind, Set<number>>();
  const pulled = new Map<CopyKind, Set<number>>();
  const rejected = new Map<CopyKind, { inactive: Set<number>; other: Set<number> }>();
  for (const k of kinds) { included.set(k, new Set()); pulled.set(k, new Set()); rejected.set(k, { inactive: new Set(), other: new Set() }); }
  for (const k of kinds) {
    if (!chosen.has(k)) continue;
    const spec = specOf(k), rj = rejected.get(k)!;
    for (const r of rowsOf("source", k)) {
      if (spec.accept && !spec.accept(r)) rj.other.add(r.id);
      else if (!r.isActive && !includeInactive) rj.inactive.add(r.id);
      else included.get(k)!.add(r.id);
    }
  }
  const pullIn = (k: CopyKind, id: number | null | undefined) => {
    const set = included.get(k)!;
    if (id == null || set.has(id) || !sourceById.get(k)?.has(id)) return false;
    set.add(id); pulled.get(k)!.add(id);
    return true;
  };
  for (let changed = true; changed;) {
    changed = false;
    for (const k of kinds) {
      const spec = specOf(k);
      for (const id of [...included.get(k)!]) {
        const r = sourceById.get(k)!.get(id)!;
        if (spec.selfParent && pullIn(k, r[spec.selfParent])) changed = true;
        for (const l of spec.links) if (l.how === "pull" && pullIn(l.kind, r[l.column])) changed = true;
      }
    }
  }

  // 2. Plan each kind in dependency order.
  const mapped = new Map<string, Mapped>();
  const plans: KindPlan[] = [];
  let creates = 0;
  const maxRows = input.maxRows ?? MAX_COPY_ROWS;

  for (const k of kinds) {
    const spec = specOf(k), cspec = codeSpec(k);
    const ids = [...included.get(k)!];
    const kp: KindPlan = {
      kind: k, label: spec.label, chosen: chosen.has(k), items: [],
      counts: { create: 0, exists: 0, conflict: 0, skipped: 0 },
      notCopied: {
        inactive: [...rejected.get(k)!.inactive].filter((id) => !included.get(k)!.has(id)).length,
        other: rejected.get(k)!.other.size,
        ...(rejected.get(k)!.other.size ? { otherReason: spec.acceptReason } : {}),
      },
    };
    plans.push(kp);
    if (!ids.length) continue;

    const scopeLink = spec.links.find((l) => l.scope);
    const parentLink = cspec?.parentField ? spec.links.find((l) => l.column === cspec.parentField) : undefined;
    const tgtRows = rowsOf("target", k);
    const scopeOfTarget = (r: Row) => (scopeLink ? r[scopeLink.column] : 0);
    // Target records by identity (name + the links that make a repeated name unique). A target record can match one source record only.
    const identity = (scopeKey: string | number, r: Row, linkOf: (c: string) => unknown) =>
      [scopeKey, norm(r[spec.match]), ...spec.keyLinks.map((c) => String(linkOf(c) ?? null))].join("|");
    const tgtByIdentity = new Map<string, Row[]>();
    for (const t of tgtRows) {
      const key = identity(scopeOfTarget(t), t, (c) => t[c]);
      tgtByIdentity.set(key, [...(tgtByIdentity.get(key) ?? []), t]);
    }
    const claimed = new Set<number>();
    const planned = new Map<string, string>(); // unique column value -> name of the record already planned for it

    // Codes for new records come from the TARGET's numbering: the next number under the prefix, per parent where the master has one.
    const template = input.templates?.[k] ?? cspec?.defaultTemplate ?? "";
    const counters = new Map<string, number>();
    const nextTargetCode = (scopeKey: string | number, ctx: { parent: string | null; name: string }): string | null => {
      if (!cspec) return null;
      const made = prefixOf(cspec, template, ctx) ?? prefixOf(cspec, template, { ...ctx, name: ctx.name.replace(/[^A-Za-z0-9]/g, "") ? ctx.name : "XX" }) ?? prefixOf(cspec, cspec.defaultTemplate, ctx);
      if (!made) return null;
      const counterKey = `${scopeKey}|${made.prefix}|${made.width}`;
      if (!counters.has(counterKey)) {
        const first = nextCode(made.prefix, made.width, tgtRows.filter((t) => scopeOfTarget(t) === scopeKey).map((t) => String(t.code ?? "")));
        counters.set(counterKey, Number(first.slice(made.prefix.length)) - 1);
      }
      const n = counters.get(counterKey)! + 1;
      counters.set(counterKey, n);
      return made.prefix + String(n).padStart(made.width, "0");
    };

    // Parents before children inside one kind.
    const depthOf = (r: Row): number => {
      let d = 0, cur: Row | undefined = r;
      for (let i = 0; i < 100 && cur && spec.selfParent && cur[spec.selfParent] != null; i++) { cur = sourceById.get(k)!.get(cur[spec.selfParent]); d++; }
      return d;
    };
    const ordered = ids.map((id) => sourceById.get(k)!.get(id)!).sort((a, b) => depthOf(a) - depthOf(b) || code(a).localeCompare(code(b)));

    for (const r of ordered) {
      const item: PlanItem = { sourceId: r.id, code: code(r), name: spec.name(r), status: "create", ...(pulled.get(k)!.has(r.id) ? { pulled: true } : {}) };
      const warnings: string[] = [];
      const done = (status: ItemStatus, extra: Partial<PlanItem> = {}) => {
        Object.assign(item, { status }, extra);
        if (warnings.length) item.warnings = warnings;
        kp.items.push(item);
        kp.counts[status]++;
        if (status === "create") creates++;
      };
      const block = (status: ItemStatus, reason: string) => { mapped.set(refKey(k, r.id), { state: "blocked", why: reason }); done(status, { reason }); };

      if (spec.accept && !spec.accept(r)) { block("skipped", spec.acceptReason ?? "not copied"); continue; }

      // Links: pull links must resolve, soft links are matched in the target or dropped.
      const values: Row = Object.fromEntries(spec.columns.map((c) => [c, r[c] ?? null]));
      const stopped: { why: string | null } = { why: null };
      const linkIds: Record<string, number | PendingRef | null> = {};
      const parentCodes: Record<string, string> = {};
      const resolvePull = (kind: CopyKind, column: string, lab: string): number | PendingRef | null | "blocked" => {
        const sid = r[column];
        if (sid == null) return null;
        const m = mapped.get(refKey(kind, sid));
        const srcName = spec.name(sourceById.get(kind)?.get(sid) ?? {}) || code(sourceById.get(kind)?.get(sid) ?? {});
        if (!m) { stopped.why = `${lab} ${srcName} was not copied`; return "blocked"; }
        if (m.state === "blocked") { stopped.why = `${lab} ${srcName} is not copied (${m.why})`; return "blocked"; }
        parentCodes[column] = m.code;
        return m.state === "target" ? m.id : { ref: m.key };
      };
      for (const l of spec.links) {
        if (l.how === "pull") {
          const v = resolvePull(l.kind, l.column, l.label);
          if (v === "blocked") break;
          linkIds[l.column] = v;
        } else {
          const sid = r[l.column];
          if (sid == null) { linkIds[l.column] = null; continue; }
          const srcRow = sourceById.get(l.kind)?.get(sid);
          const m = mapped.get(refKey(l.kind, sid));
          if (m?.state === "target") linkIds[l.column] = m.id;
          else if (m?.state === "new") linkIds[l.column] = { ref: m.key };
          else {
            // Not chosen: use the target's record of the same name, if it has one. A same-name record that conflicted is a different thing.
            const want = srcRow ? norm(srcRow[specOf(l.kind).match]) : null;
            const hits = want != null && m?.state !== "blocked" ? rowsOf("target", l.kind).filter((x) => norm(x[specOf(l.kind).match]) === want) : [];
            if (hits.length === 1) linkIds[l.column] = hits[0].id;
            else {
              linkIds[l.column] = null;
              warnings.push(`${l.label} ${srcRow ? `${specOf(l.kind).name(srcRow)} ` : ""}${hits.length > 1 ? "matches more than one record in the target company" : "is not in the target company"}, so it was left blank.`);
            }
          }
        }
      }
      if (stopped.why) { block("skipped", stopped.why); continue; }
      let selfParent: number | PendingRef | null = null;
      if (spec.selfParent && r[spec.selfParent] != null) {
        const v = resolvePull(k, spec.selfParent, `Parent ${spec.singular.toLowerCase()}`);
        if (v === "blocked") { block("skipped", stopped.why!); continue; }
        selfParent = v;
      }
      const linkOf = (c: string) => (c === spec.selfParent ? selfParent : linkIds[c]);
      // Where the record would live: a target parent id, a parent created by this copy, or (no parent) the whole company.
      const scope = scopeLink ? linkIds[scopeLink.column] : 0;
      const scopeKey = scope !== null && typeof scope === "object" ? scope.ref : scope ?? 0;
      const isNew = (v: unknown) => v !== null && typeof v === "object";

      // The same record already in the target? Then it is matched, never changed.
      const undecidable = isNew(scope) || spec.keyLinks.some((c) => isNew(linkOf(c)));
      const hit = undecidable ? undefined : (tgtByIdentity.get(identity(scopeKey, r, linkOf)) ?? []).find((t) => !claimed.has(t.id));
      if (hit) {
        claimed.add(hit.id);
        const diffs = spec.same.filter((c) => norm(hit[c]) !== norm(r[c])).map((c) => `${label(c)}: target has ${show(hit[c])}, source has ${show(r[c])}`);
        if (diffs.length) { block("conflict", `'${spec.name(r)}' is already in the target (code ${hit.code}) but differs (${diffs.join("; ")})`); continue; }
        mapped.set(refKey(k, r.id), { state: "target", id: hit.id, code: String(hit.code) });
        done("exists", { targetId: hit.id, targetCode: String(hit.code) });
        continue;
      }

      // A different record already uses a name the database keeps unique (a short name).
      let clash: string | null = null;
      for (const col of spec.unique) {
        const v = norm(r[col]);
        if (v == null || v === "") continue;
        const other = tgtRows.find((x) => scopeOfTarget(x) === scopeKey && norm(x[col]) === v);
        const earlier = planned.get(`${scopeKey}|${col}|${v}`);
        if (other) { clash = `${label(col)} '${r[col]}' is already used in the target by ${spec.name(other)} (code ${other.code})`; break; }
        if (earlier) { clash = `${label(col)} '${r[col]}' is already used by ${earlier}, copied in the same run`; break; }
      }
      if (clash) { block("conflict", clash); continue; }

      const newCode = nextTargetCode(scopeKey, { parent: parentLink ? parentCodes[parentLink.column] ?? null : null, name: String(r[cspec?.nameField ?? spec.match] ?? "") });
      if (!newCode) { block("conflict", "A code could not be made from the target's Code Numbering rule."); continue; }
      if (newCode.length > codeMax(k)) { block("conflict", `The next code, ${newCode}, is longer than the ${codeMax(k)} characters a code may have. Shorten the rule in Code Numbering.`); continue; }
      for (const col of spec.unique) { const v = norm(r[col]); if (v != null && v !== "") planned.set(`${scopeKey}|${col}|${v}`, spec.name(r)); }

      values.code = newCode;
      for (const l of spec.links) values[l.column] = linkIds[l.column] ?? null;
      if (spec.selfParent) values[spec.selfParent] = selfParent;
      mapped.set(refKey(k, r.id), { state: "new", key: refKey(k, r.id), code: newCode });
      done("create", { values, depth: depthOf(r), newCode });
    }
  }

  const totals: Record<ItemStatus, number> = { create: 0, exists: 0, conflict: 0, skipped: 0 };
  let warnings = 0;
  for (const kp of plans) {
    for (const s of Object.keys(totals) as ItemStatus[]) totals[s] += kp.counts[s];
    warnings += kp.items.reduce((n, i) => n + (i.warnings?.length ?? 0), 0);
  }
  if (creates > maxRows) throw new CopyTooLargeError(creates, maxRows);
  return { kinds: plans.filter((p) => p.items.length || p.chosen), totals, warnings };
}

export class CopyTooLargeError extends Error {
  constructor(public creates: number, public max: number) {
    super(`This copy would create ${creates} records; one copy can create at most ${max}. Choose fewer masters.`);
  }
}

/** The plan as the screen needs it: no column values. */
export function publicPlan(plan: CopyPlan): CopyPlan {
  return { ...plan, kinds: plan.kinds.map((k) => ({ ...k, items: k.items.map(({ values, depth, ...rest }) => rest) })) };
}
