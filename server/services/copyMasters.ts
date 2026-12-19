import { createHash } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { db } from "../db";
import * as S from "../db/schema";
import { HttpError } from "../routes/_util";
import { closureOf, CopyTooLargeError, COPY_ORDER, planCopy, publicPlan, specOf, type CopyKind, type CopyPlan, type PendingRef, type Row } from "../../shared/copyMasters";
import { inActorTx, type Actor, type Tx } from "./purchase/common";
import { listRules } from "./codeRules";
import { lockCompaniesMasters } from "./masterWriteLock";

// Copy Master (see plan.md): copy setup masters from one company into another. Codes are not copied: new records are numbered by the target's
// own Code Numbering. Create-only: a record the target already has (same name) is matched and never changed. The preview and the real copy use the same planner (shared/copyMasters.ts); the real copy plans again inside its transaction,
// after locking the target company, so a preview that went stale cannot cause a wrong write.

const TABLES: Record<CopyKind, any> = {
  "account-groups": S.accountGroup, "account-sub-groups": S.accountSubGroup, "general-ledger": S.generalLedger,
  areas: S.area, "sub-areas": S.subArea, agents: S.agent,
  "product-groups": S.productGroup, "product-sub-groups": S.productSubGroup, "product-units": S.productUnit, "stock-categories": S.stockCategory, locations: S.location,
  narrations: S.narration,
};

type Reader = Pick<typeof db, "select" | "execute">;
const CHUNK = 500;

export interface CompanyRef { id: number; code: string; name: string }
export interface CopyInput { sourceCompanyId: number; targetCompanyId: number; kinds: CopyKind[]; includeInactive: boolean }
export interface CopyResult { source: CompanyRef; target: CompanyRef; plan: CopyPlan; fingerprint: string; created?: Partial<Record<CopyKind, number>> }

async function companyOf(id: number, what: string): Promise<CompanyRef> {
  const [c] = await db.select({ id: S.company.id, code: S.company.code, name: S.company.name, deletedAt: S.company.deletedAt }).from(S.company).where(eq(S.company.id, id));
  if (!c) throw new HttpError(404, `${what} company not found.`, what === "Source" ? "sourceCompanyId" : "targetCompanyId");
  if (c.deletedAt) throw new HttpError(409, `The ${what.toLowerCase()} company is in the Trash. Restore it first.`);
  return { id: c.id, code: c.code, name: c.name };
}

async function loadRows(exec: Reader, companyId: number, kinds: CopyKind[]): Promise<Partial<Record<CopyKind, Row[]>>> {
  const out: Partial<Record<CopyKind, Row[]>> = {};
  for (const k of closureOf(kinds)) {
    const t = TABLES[k], scope = specOf(k).links.find((l) => l.scope);
    // A child master (Sub Group, Sub Area...) has no company column: it belongs to a company through its parent.
    out[k] = scope
      ? await exec.select().from(t).where(inArray(t[scope.column], exec.select({ id: TABLES[scope.kind].id }).from(TABLES[scope.kind]).where(eq(TABLES[scope.kind].companyId, companyId))))
      : await exec.select().from(t).where(eq(t.companyId, companyId));
  }
  return out;
}

async function planFor(exec: Reader, input: CopyInput): Promise<CopyPlan> {
  const [source, target] = await Promise.all([loadRows(exec, input.sourceCompanyId, input.kinds), loadRows(exec, input.targetCompanyId, input.kinds)]);
  // New records are numbered by the TARGET company's Code Numbering rules (the built-in rule where the target's is Manual).
  const templates: Partial<Record<CopyKind, string>> = {};
  for (const r of await listRules(input.targetCompanyId)) if (r.mode === "SUGGESTED") templates[r.key as CopyKind] = r.template;
  try {
    return planCopy({ kinds: input.kinds, source, target, includeInactive: input.includeInactive, templates });
  } catch (e) {
    if (e instanceof CopyTooLargeError) throw new HttpError(400, e.message);
    throw e;
  }
}

async function checkedCompanies(input: CopyInput) {
  if (input.sourceCompanyId === input.targetCompanyId) throw new HttpError(400, "Choose two different companies: the source and the target are the same.", "targetCompanyId");
  const [source, target] = [await companyOf(input.sourceCompanyId, "Source"), await companyOf(input.targetCompanyId, "Target")];
  return { source, target };
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value as Record<string, unknown>).sort().map((key) => [key, canonical((value as Record<string, unknown>)[key])]));
  }
  return value;
}

function fingerprintFor(input: CopyInput, source: CompanyRef, target: CompanyRef, plan: CopyPlan): string {
  // Include the full private plan (including rows to insert), not just the displayed counts.
  return createHash("sha256").update(JSON.stringify(canonical({ input, source, target, plan }))).digest("hex");
}

/** What a copy would do, without writing anything. */
export async function previewCopy(input: CopyInput): Promise<CopyResult> {
  const { source, target } = await checkedCompanies(input);
  const plan = await planFor(db, input);
  return { source, target, plan: publicPlan(plan), fingerprint: fingerprintFor(input, source, target, plan) };
}

/** Copies the masters the planner marks "create", all or nothing. */
export async function runCopy(input: CopyInput, actor: Actor, expectedFingerprint: string): Promise<CopyResult> {
  const { source, target } = await checkedCompanies(input);
  if (!/^[\da-f]{64}$/i.test(expectedFingerprint)) throw new HttpError(400, "Preview this copy before copying it.", "expectedFingerprint");
  return inActorTx({ ...actor, reason: `Copy Master: from ${source.code} to ${target.code}` }, undefined, async (tx: Tx) => {
    await lockCompaniesMasters(tx, [source.id, target.id]);
    // Re-plan under both company locks and refuse a changed source, target, or numbering rule.
    const plan = await planFor(tx as unknown as Reader, input);
    const fingerprint = fingerprintFor(input, source, target, plan);
    if (fingerprint !== expectedFingerprint) throw new HttpError(409, "The preview is out of date because a master or code-numbering rule changed. Preview again and confirm the updated copy.", "expectedFingerprint");
    const ids = new Map<string, number>(); // "kind#sourceId" -> id of the record this copy created
    const created: Partial<Record<CopyKind, number>> = {};

    for (const kp of plan.kinds) {
      const items = kp.items.filter((i) => i.status === "create");
      if (!items.length) continue;
      const spec = specOf(kp.kind), t = TABLES[kp.kind];
      const scopeColumn = spec.links.find((l) => l.scope)?.column;
      const resolve = (v: unknown) => {
        if (v !== null && typeof v === "object") {
          const id = ids.get((v as PendingRef).ref);
          if (id == null) throw new Error(`Copy Master: ${(v as PendingRef).ref} was not created before it was needed.`);
          return id;
        }
        return v ?? null;
      };
      // Same-table parents (ledger parent, location parent) are created level by level, so a child always finds its parent.
      for (const depth of [...new Set(items.map((i) => i.depth ?? 0))].sort((a, b) => a - b)) {
        const level = items.filter((i) => (i.depth ?? 0) === depth);
        for (let from = 0; from < level.length; from += CHUNK) {
          const chunk = level.slice(from, from + CHUNK);
          const values: Row[] = chunk.map((i) => ({
            ...Object.fromEntries(Object.entries(i.values!).map(([c, v]) => [c, resolve(v)])),
            ...(scopeColumn ? {} : { companyId: target.id }),
          }));
          const back = await tx.insert(t).values(values).returning({ id: t.id, code: t.code, ...(scopeColumn ? { scope: t[scopeColumn] } : {}) });
          // Match what came back to the records sent by (scope, code), which is unique, instead of trusting the row order.
          const byKey = new Map<string, number>(back.map((b: Row) => [`${b.scope ?? 0}|${String(b.code).toLowerCase()}`, b.id]));
          chunk.forEach((item, n) => {
            const id = byKey.get(`${scopeColumn ? values[n][scopeColumn] : 0}|${String(values[n].code).toLowerCase()}`);
            if (id == null) throw new Error(`Copy Master: could not read back ${kp.kind} ${item.newCode}.`);
            ids.set(`${kp.kind}#${item.sourceId}`, id);
          });
        }
      }
      created[kp.kind] = items.length;
    }
    return { source, target, plan: publicPlan(plan), fingerprint, created };
  });
}

export { COPY_ORDER };
