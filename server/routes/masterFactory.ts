import { Router } from "express";
import { and, asc, eq, getTableColumns, getTableName, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import { HttpError, idParam, sameCompany, wrap } from "./_util";
import { actorOf } from "./_input";
import { inActorTx } from "../services/purchase/common";
import { lockCompanyMasters } from "../services/masterWriteLock";
import { activeJobFor, startJob } from "../services/ledgerReassign";
import { normalizeText, type MasterDef } from "../../shared/masters";

type CountSrc = { table: any; column: string };
type RefSrc = { table: any; column: string; via: string };

export interface ServerCfg {
  table: any;
  scope?: "global"; // company-scoped nahi (Company, User): list sab ki, insert me companyId nahi
  parent?: { column: string; table: any }; // child masters (company parent ke through)
  counts?: Record<string, CountSrc | CountSrc[]>;
  refs?: Record<string, RefSrc>; // doosri table ka column list me laana (jaise userName)
  orderBy?: (t: any, extras: Record<string, any>) => any;
  // Runs on the raw request body before it is parsed: lets a master fill fields the form hides for some kinds of row (e.g. a Round Off term).
  beforeParse?: (raw: Record<string, any>) => Record<string, any>;
  validate?: (data: Record<string, any>, ctx: { companyId: number; id?: number }) => Promise<void>;
  afterWrite?: (data: Record<string, any>, id: number) => Promise<void>; // save ke baad related rows sync karne ke liye
  beforeDelete?: (row: Record<string, any>) => Promise<void>;
  // Delete moves the record to a Trash instead of removing it (companies): this replaces the delete and its "linked records" guard, and
  // rows with deletedAt set are not listed or editable.
  trash?: (id: number) => Promise<void>;
}

const fieldOf = (def: MasterDef, name: string) => def.fields.find((f) => f.name === name)!;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const decPlaces = (v: number) => { const t = String(v); return t.includes("e") ? 99 : t.includes(".") ? t.split(".")[1].length : 0; };
const validIso = (v: string) => {
  const d = new Date(v + "T00:00:00Z");
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};

// Shared definition se zod schema: server me wahi rules jo UI me dikhte hain. readOnly fields schema me nahi (ignore hote hain).
export function buildSchema(def: MasterDef, opts?: { lenient?: boolean }) {
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const f of def.fields) {
    if (f.readOnly) continue;
    // lenient: conditional fields (showIf/requiredIf) optional parse hote hain; applyConditions unhe type ke hisaab se enforce karta hai
    const req = !!f.required && !(opts?.lenient && (f.showIf || f.requiredIf));
    const msgReq = `${f.label} is required.`;
    let s: z.ZodTypeAny;
    if (f.type === "text") {
      let b: z.ZodTypeAny = z.string({ required_error: msgReq, invalid_type_error: msgReq }).trim().max(f.max ?? 255, `${f.label} can be at most ${f.max} characters.`);
      if (req) b = (b as z.ZodString).min(1, msgReq);
      if (f.format === "email") b = b.refine((v: string) => v === "" || EMAIL.test(v), "Enter a valid email address.");
      // Names (masterName) are trimmed, space-collapsed and UPPERCASE; the length is checked again afterwards because some letters grow when uppercased ("ß" -> "SS").
      const norm = (v: string) => normalizeText(f, v);
      const fits = (v: unknown) => v == null || String(v).length <= (f.max ?? 255);
      const tooLong = `${f.label} can be at most ${f.max} characters.`;
      s = req ? b.transform(norm).refine(fits, tooLong) : z.union([b, z.null()]).optional().transform((v) => (v == null || v === "" ? null : norm(v as string))).refine(fits, tooLong);
    } else if (f.type === "number") {
      let n = z.number({ required_error: msgReq, invalid_type_error: `${f.label} must be a number.` });
      if (f.decimals === 0) n = n.int(`${f.label} must be a whole number.`);
      if (f.min != null) n = n.min(f.min, `${f.label} must be at least ${f.min}.`);
      if (f.maxValue != null) n = n.max(f.maxValue, `${f.label} must be at most ${f.maxValue}.`);
      let nn: z.ZodTypeAny = n;
      if ((f.decimals ?? 0) > 0) nn = n.refine((v) => decPlaces(v) <= 6 && Math.abs(v) < 1e12, `${f.label}: at most 6 decimal places and below 1 trillion.`); // numeric(18,6)
      s = req ? nn : nn.nullable().optional();
    } else if (f.type === "lines") {
      const colShape: Record<string, z.ZodTypeAny> = {};
      for (const c of f.lines!.columns) {
        const m = `${f.label}: ${c.label} is required.`;
        let cs: z.ZodTypeAny;
        if (c.type === "lookup") cs = z.number({ required_error: m, invalid_type_error: m }).int();
        else {
          let nn = z.number({ required_error: m, invalid_type_error: `${c.label} must be a number.` });
          if (c.positive) nn = nn.gt(0, `${f.label}: ${c.label} must be greater than 0.`);
          cs = nn.refine((v) => decPlaces(v) <= 6 && Math.abs(v) < 1e12, `${f.label}: ${c.label} has too many decimals.`);
        }
        colShape[c.name] = c.required ? cs : cs.nullable().optional();
      }
      s = z.array(z.object(colShape)).max(200).optional().default([]);
    } else if (f.type === "date") {
      const msg = `${f.label} must be a valid date (YYYY-MM-DD).`;
      const d = z.string({ required_error: msgReq, invalid_type_error: msg }).regex(/^\d{4}-\d{2}-\d{2}$/, msg).refine(validIso, msg);
      s = req ? d : z.union([d, z.null()]).optional();
    } else if (f.type === "select") {
      const e = z.enum(f.options!.map((o) => o.value) as [string, ...string[]], { errorMap: () => ({ message: msgReq }) });
      s = req ? e : e.nullable().optional();
    } else if (f.type === "lookup") {
      const n = z.number({ required_error: msgReq, invalid_type_error: msgReq }).int();
      s = req ? n : n.nullable().optional();
    } else {
      s = z.boolean();
    }
    shape[f.name] = s;
  }
  return z.object(shape);
}

function toDb(def: MasterDef, data: Record<string, any>) {
  const out: Record<string, any> = {};
  for (const f of def.fields) {
    if (f.readOnly || f.type === "lines") continue; // isClosed jaise fields form se kabhi nahi badalte; lines ko custom router sambhalta hai
    const v = data[f.name] ?? null;
    if (f.type === "date") out[f.name] = v == null ? null : new Date(v + "T00:00:00Z");
    else out[f.name] = f.type === "number" && v != null && (f.decimals ?? 0) > 0 ? String(v) : v; // numeric column string leta hai
  }
  return out;
}

export function masterRouter(def: MasterDef, cfg: ServerCfg) {
  const r = Router();
  const t = cfg.table;
  const schema = buildSchema(def);
  const tName = getTableName(t);
  const global = cfg.scope === "global";

  const parse = (raw: unknown) => {
    const p = schema.safeParse(cfg.beforeParse && raw && typeof raw === "object" ? cfg.beforeParse({ ...(raw as Record<string, any>) }) : raw);
    if (!p.success) {
      const issue = p.error.issues[0];
      throw new HttpError(400, issue.message, String(issue.path[0] ?? ""));
    }
    return p.data as Record<string, any>;
  };

  const selectRows = (o: { companyId?: number; id?: number }) => {
    const outer = (col: string) => sql`${sql.identifier(tName)}.${sql.identifier(col)}`; // outer table explicit qualify: inner "id" se confuse na ho
    const extras: Record<string, any> = {};
    for (const [k, c] of Object.entries(cfg.counts ?? {})) {
      // Ek count kai tables ka jod ho sakta hai (jaise Journal + Cash/Bank lines)
      const parts = (Array.isArray(c) ? c : [c]).map(
        (x) => sql`(select count(*)::int from ${sql.identifier(getTableName(x.table))} ref where ref.${sql.identifier(x.column)} = ${outer("id")})`,
      );
      extras[k] = sql<number>`(${sql.join(parts, sql` + `)})`;
    }
    for (const [k, x] of Object.entries(cfg.refs ?? {})) {
      extras[k] = sql`(select ref.${sql.identifier(x.column)} from ${sql.identifier(getTableName(x.table))} ref where ref."id" = ${outer(x.via)})`;
    }
    const conds: any[] = [];
    if (o.id != null) conds.push(eq(t.id, o.id));
    if (cfg.trash) conds.push(isNull(t.deletedAt));
    if (o.companyId != null && !global) {
      conds.push(
        cfg.parent
          ? inArray(t[cfg.parent.column], db.select({ id: cfg.parent.table.id }).from(cfg.parent.table).where(eq(cfg.parent.table.companyId, o.companyId)))
          : eq(t.companyId, o.companyId),
      );
    }
    return db.select({ ...getTableColumns(t), ...extras }).from(t).where(and(...conds)).orderBy(cfg.orderBy ? cfg.orderBy(t, extras) : asc(t.code));
  };

  const parentCompany = async (parentId: number): Promise<number | null> => {
    const [p] = await db.select({ companyId: cfg.parent!.table.companyId }).from(cfg.parent!.table).where(eq(cfg.parent!.table.id, parentId));
    return p?.companyId ?? null;
  };

  async function assertUnique(data: Record<string, any>, companyId: number | null, excludeId?: number) {
    for (const set of def.unique) {
      const conds: any[] = [];
      let skip = false;
      for (const name of set) {
        const v = data[name];
        if (v == null) { skip = true; break; }
        conds.push(fieldOf(def, name).type === "text" ? sql`lower(${t[name]}) = lower(${String(v)})` : eq(t[name], v)); // lower() on both sides in Postgres: the same comparison the unique indexes make
      }
      if (skip) continue;
      if (!cfg.parent && !global && companyId != null) conds.push(eq(t.companyId, companyId));
      if (excludeId != null) conds.push(ne(t.id, excludeId));
      const [hit] = await db.select({ id: t.id }).from(t).where(and(...conds)).limit(1);
      if (hit) {
        const last = [...set].reverse().find((n) => fieldOf(def, n).type === "text")!;
        const f = fieldOf(def, last);
        throw new HttpError(409, `${f.label} '${data[last]}' already exists in this ${def.uniqueScope === "system" ? "system" : def.parent ? def.parent.label : global ? "system" : "company"}.`, last);
      }
    }
  }

  r.get("/", wrap(async (req, res) => {
    const companyId = Number(req.query.companyId);
    if (!Number.isInteger(companyId) && !global) throw new HttpError(400, "companyId is required.");
    res.json(await selectRows({ companyId }));
  }));

  // Bounded search for large masters. The palette must not download every ledger/bill just to find a name.
  r.get("/search", wrap(async (req, res) => {
    const companyId = Number(req.query.companyId);
    if (!Number.isInteger(companyId) && !global) throw new HttpError(400, "companyId is required.");
    const text = String(req.query.q ?? "").trim().toLowerCase();
    if (text.length < 1) throw new HttpError(400, "q is required.", "q");
    if (text.length > 120) throw new HttpError(400, "q must be at most 120 characters.", "q");
    const rawLimit = Number(req.query.limit ?? 30);
    const limit = Math.max(1, Math.min(50, Number.isFinite(rawLimit) ? Math.trunc(rawLimit) : 30));
    const fields = [...new Set(["code", ...def.labelFields])].filter((name) => t[name]);
    if (!fields.length) return res.json([]);
    const conds: any[] = [
      ...(cfg.trash ? [isNull(t.deletedAt)] : []),
      ...(global ? [] : [cfg.parent
        ? inArray(t[cfg.parent.column], db.select({ id: cfg.parent.table.id }).from(cfg.parent.table).where(eq(cfg.parent.table.companyId, companyId)))
        : eq(t.companyId, companyId)]),
      or(...fields.map((name) => sql`lower(cast(${t[name]} as text)) like ${`%${text}%`}`)),
    ];
    const rank = sql<number>`least(${sql.join(fields.map((name) => sql`case when lower(cast(${t[name]} as text)) = ${text} then 0 when lower(cast(${t[name]} as text)) like ${`${text}%`} then 1 else 2 end`), sql`, `)})`;
    const selection: Record<string, any> = { id: t.id };
    for (const name of fields) selection[name] = t[name];
    res.json(await db.select(selection).from(t).where(and(...conds)).orderBy(rank, cfg.orderBy ? cfg.orderBy(t, {}) : asc(t.id)).limit(limit));
  }));

  r.post("/", wrap(async (req, res) => {
    const companyId = Number(req.query.companyId);
    if (!Number.isInteger(companyId) && !global) throw new HttpError(400, "companyId is required.");
    const data = parse(req.body);
    if (cfg.parent && (await parentCompany(data[def.parent!.field])) !== companyId)
      throw new HttpError(400, `${def.parent!.label} not found in this company.`, def.parent!.field);
    await cfg.validate?.(data, { companyId: global ? 0 : companyId });
    const values = { ...toDb(def, data), ...(cfg.parent || global ? {} : { companyId }) };
    const [created] = await inActorTx(await actorOf(req), undefined, async (tx) => {
      if (!global) await lockCompanyMasters(tx, companyId);
      await assertUnique(data, global ? null : companyId);
      return tx.insert(t).values(values).returning({ id: t.id });
    }); // the actor goes to the audit trail
    await cfg.afterWrite?.(data, created.id);
    res.status(201).json((await selectRows({ id: created.id }))[0]);
  }));

  r.put("/:id", wrap(async (req, res) => {
    const id = idParam(req.params.id, def.singular);
    const [existing] = await db.select().from(t).where(eq(t.id, id));
    if (!existing || (cfg.trash && existing.deletedAt)) throw new HttpError(404, `${def.singular} not found.`);
    const companyId: number = global ? id : cfg.parent ? (await parentCompany(existing[cfg.parent.column]))! : existing.companyId;
    if (!global) sameCompany(req.query.companyId, companyId, def.singular);
    const data = parse(req.body);
    if (cfg.parent && (await parentCompany(data[def.parent!.field])) !== companyId)
      throw new HttpError(400, `${def.parent!.label} must belong to the same company.`, def.parent!.field);
    await cfg.validate?.(data, { companyId, id });
    const jobKind = def.key === "purchase-terms" ? "PURCHASE_TERM" : def.key === "sales-terms" ? "SALES_TERM" : null;
    const oldLedger = jobKind ? (existing.generalLedgerId as number | null) : null;
    const newLedger = jobKind ? ((data.generalLedgerId as number | null | undefined) ?? null) : null;
    const moved = !!(jobKind && oldLedger && newLedger && oldLedger !== newLedger);
    const scope = req.query.reassign === "ALL" ? "ALL" : "UPCOMING"; // what happens to transactions already posted with the old ledger
    if (moved && (await activeJobFor(companyId, jobKind!, id))) throw new HttpError(409, "The previous ledger reassignment for this term is still running. Wait for it to finish, then change the ledger again.");
    const actor = await actorOf(req);
    await inActorTx(moved ? { ...actor, reason: `Ledger of term "${existing.name}" changed in the master (${scope === "ALL" ? "transactions to date are reassigned" : "upcoming transactions only"})` } : actor, undefined,
      async (tx) => {
        if (!global) await lockCompanyMasters(tx, companyId);
        await assertUnique(data, global ? null : companyId, id);
        return tx.update(t).set(toDb(def, data)).where(eq(t.id, id));
      });
    // "All till date": the move of the posted transactions runs in the background, after the master is saved (new postings already use the new ledger)
    const ledgerJob = moved && scope === "ALL"
      ? await startJob({ companyId, kind: jobKind!, masterId: id, masterName: String(existing.name), fromLedgerId: oldLedger!, toLedgerId: newLedger!, userId: (actor as { userId?: number | null }).userId ?? null })
      : null;
    await cfg.afterWrite?.(data, id);
    res.json({ ...(await selectRows({ id }))[0], ...(ledgerJob ? { ledgerJob: { id: ledgerJob.id, total: ledgerJob.total } } : {}) });
  }));

  r.delete("/:id", wrap(async (req, res) => {
    if (def.noDelete) throw new HttpError(409, def.noDelete);
    const id = idParam(req.params.id, def.singular);
    const [row] = await selectRows({ id });
    if (!row) throw new HttpError(404, `${def.singular} not found.`);
    const companyId = global ? null : cfg.parent ? await parentCompany((row as any)[cfg.parent.column]) : (row as any).companyId as number;
    if (!global) sameCompany(req.query.companyId, companyId, def.singular);
    if (cfg.trash) {
      await cfg.trash(id);
      return void res.json({ ok: true });
    }
    for (const c of def.counts ?? []) {
      const n = (row as any)[c.key] as number;
      if (n > 0) throw new HttpError(409, `Cannot delete: ${n} ${c.label} linked to this ${def.singular}.`);
    }
    await cfg.beforeDelete?.(row as Record<string, any>);
    await inActorTx(await actorOf(req), undefined, async (tx) => {
      if (companyId != null) await lockCompanyMasters(tx, companyId);
      return tx.delete(t).where(eq(t.id, id));
    });
    res.json({ ok: true });
  }));

  return r;
}

// Type ke hisaab se conditional rules (Product): chhupe fields null/[] ho jaate hain, zaroori fields enforce hote hain
export function applyConditions(def: MasterDef, data: Record<string, any>) {
  const out: Record<string, any> = { ...data };
  const inList = (c: { field: string; in: string[] } | undefined) => !!c && c.in.includes(String(out[c.field] ?? ""));
  for (const f of def.fields) {
    if (f.readOnly) continue;
    if (f.showIf && !inList(f.showIf)) { out[f.name] = f.type === "checkbox" ? false : f.type === "lines" ? [] : null; continue; }
    const v = out[f.name];
    if (f.type === "lines") {
      const min = f.lines?.min ?? (f.required || inList(f.requiredIf) ? 1 : 0);
      if (min && (v as unknown[]).length < min) throw new HttpError(400, `${f.label}: add at least ${min} line.`, f.name);
      continue;
    }
    if ((f.required || inList(f.requiredIf)) && f.type !== "checkbox" && (v == null || v === ""))
      throw new HttpError(400, `${f.label} is required.`, f.name);
  }
  return out;
}
