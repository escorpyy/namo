import { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { flushSync } from "react-dom";
import { codeSpec } from "../../shared/codeRules";
import { fillProductLedgers } from "../lib/productDefaults";
import { rememberCreated, withLastParents } from "../lib/lastParent";
import { useCodeLock } from "../lib/useCodeLock";
import { MASTERS, matchWhere, type MasterDef, type Opt } from "../../shared/masters";
import { ApiError, codeRulesApi, ledgerReassignApi, masterApi, productGLDefaultsApi, type ProductGLDefaults } from "../api";
import { useOnMasterChanged } from "../lib/masterEvents";
import { copyMasterForm, emptyForm, recordLabel, recordTitle, sameForm, tabsOf, toForm, toPayload, validate, type Errors, type FormState, type Row } from "../lib/form";
import type { Mode, MsgKind, StatusInfo } from "../types";
import { MasterForm } from "../components/MasterForm";
import { MasterList } from "../components/MasterList";
import { Dialog, useDialog, type DialogSpec } from "../components/Dialog";
import { askLedgerChange } from "../lib/ledgerChange";
import { ShortcutsOverlay } from "../components/ShortcutsOverlay";

const q = (sel: string) => document.querySelector<HTMLElement>(sel);
type FieldDefWhere = import("../../shared/masters").LookupWhere | undefined;
const rawFocus = (n: string) => (q(`[data-field="${n}"]`) ?? q(`[data-field^="${n}."]`))?.focus();
const focusForm = () => setTimeout(() => q("[data-zone=form] [data-nav]")?.focus(), 0);
const sortRows = (def: MasterDef, a: Row[]) => {
  const k = def.sortBy ?? "code", dir = def.sortDir === "desc" ? -1 : 1;
  return [...a].sort((x, y) => dir * String(x[k] ?? "").localeCompare(String(y[k] ?? "")));
};

interface Props {
  def: MasterDef;
  companyId: number;
  initialRecordId?: number | null;
  setStatus: (s: StatusInfo) => void;
  dirtyRef: MutableRefObject<boolean>;
  externalMessage: { text: string; n: number } | null;
  calendar: "BS" | "AD";
  onContextChanged: () => void;
  userId?: number; // who is editing: recorded by the audit trail
}

export default function MasterScreen({ def, companyId, initialRecordId = null, setStatus, dirtyRef, externalMessage, calendar, onContextChanged, userId }: Props) {
  const api = useMemo(() => masterApi(def.key), [def.key]);
  // Generated codes are displayed but never focused. When a master has a code,
  // start on the identity field immediately after it: Name, or Description for
  // the older masters that use that field name. Masters without a code keep their
  // first editable field as the starting point.
  const identityField = def.fields.find((f) => f.name === "name") ?? def.fields.find((f) => f.name === "description");
  const firstField = (def.fields.some((f) => f.name === "code")
    ? identityField
    : (def.fields.find((f) => f.name !== "code" && !f.readOnly) ?? def.fields[0]))?.name ?? "";
  const [items, setItems] = useState<Row[]>([]);
  const [lookupRows, setLookupRows] = useState<Record<string, Row[]>>({});
  const [scopedRows, setScopedRows] = useState<Record<string, Row[]>>({}); // lookupScope=record fields ke options
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [mode, setMode] = useState<Mode>("view");
  const [form, setForm] = useState<FormState>(() => emptyForm(def));
  const initialUserAction = useRef(false);
  const returnToViewId = useRef<number | null>(null);
  const [inherited, setInherited] = useState<FormState | null>(null); // a new form as it opened, parents filled in
  const [productGLDefaults, setProductGLDefaults] = useState<ProductGLDefaults | null>(null);
  const lastProductDefaults = useRef<Record<string, string>>({});
  const [errors, setErrors] = useState<Errors>({});
  const [search, setSearch] = useState("");
  const [dialog, setDialog] = useState<DialogSpec | null>(null);
  const [help, setHelp] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ text: string; kind: MsgKind }>({ text: "Ready", kind: "info" });
  const [tab, setTab] = useState("");
  // Code numbering: a new record's code is suggested from the master's rule (shared/codeRules.ts) until the user types a code of their own.
  const codeSpecOf = codeSpec(def.key);
  const [autoCode, setAutoCode] = useState("");
  const [codeHint, setCodeHint] = useState("");
  const ruleLocked = useCodeLock(companyId, def.key);
  const [codeTooLong, setCodeTooLong] = useState(false); // the rule cannot make a code that fits: let the user type one
  const [renumber, setRenumber] = useState(0);
  const codeLocked = ruleLocked && !codeTooLong;
  const codeTouched = useRef(false), autoRef = useRef("");
  const savingRef = useRef(false);
  const searchRef = useRef<HTMLInputElement>(null);

  const dlg = useDialog();
  // The status bar keeps every message; a warning or an error also stops the person with a dialog (title: optional heading for it).
  const flash = (text: string, kind: MsgKind = "info", title?: string) => {
    setMsg({ text, kind });
    if (kind === "err") void dlg.error(text, { title });
    else if (kind === "warn") void dlg.warning(text, { title });
  };
  // Field kisi doosre tab me ho to pehle wo tab kholo, phir focus
  const focusField = (n: string) => {
    const requested = n.split(".")[0];
    const target = requested === "code" ? firstField : n;
    const f = def.fields.find((x) => x.name === target.split(".")[0]);
    if (f?.tab) setTab(f.tab);
    if (target) setTimeout(() => rawFocus(target), f?.tab ? 40 : 0);
  };
  const selected = items.find((i) => i.id === selectedId) ?? null;
  const showView = (record: Row | null) => {
    returnToViewId.current = record?.id ?? null;
    setSelectedId(record?.id ?? null);
    setMode("view");
    setForm(record ? toForm(def, record) : emptyForm(def));
    setErrors({});
  };

  useEffect(() => {
    if (def.key !== "products") { setProductGLDefaults(null); return; }
    let live = true;
    productGLDefaultsApi.get(companyId).then((defaults) => { if (live) setProductGLDefaults(defaults); })
      .catch(() => { if (live) setProductGLDefaults(null); });
    return () => { live = false; };
  }, [companyId, def.key]);
  const withProductGLDefaults = (value: FormState, previous = lastProductDefaults.current, forceNew = false): FormState => {
    if (def.key !== "products" || (mode !== "new" && !forceNew)) return value;
    const { form: next, applied } = fillProductLedgers(productGLDefaults, value, previous);
    lastProductDefaults.current = applied;
    return next;
  };
  useEffect(() => {
    if (def.key !== "products" || !productGLDefaults || mode !== "new") return;
    setForm((current) => withProductGLDefaults(current));
    // Defaults load after the form is mounted; fill only blank or previously inherited values.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productGLDefaults, def.key, mode, companyId]);

  const baseline = mode === "edit" && selected ? toForm(def, selected) : mode === "new" ? { ...(inherited ?? emptyForm(def)), ...(autoCode ? { code: autoCode } : {}) } : emptyForm(def); // a suggested code alone is not a change
  const dirty = mode !== "view" && !sameForm(def, form, baseline);

  const filtered = useMemo(() => {
    const s = search.trim().toLowerCase();
    if (!s) return items;
    return items.filter((i) => Object.entries(i).some(([k, v]) => typeof v === "string" && k !== "createdAt" && k !== "updatedAt" && v.toLowerCase().includes(s)));
  }, [items, search]);

  // Lookup options: doosre masters ki list (ya apni hi list, parent location jaise cases me)
  const rowsOf = (key: string): Row[] => (key === def.key ? items : (lookupRows[key] ?? []));

  const lookups = useMemo(() => {
    const out: Record<string, Opt[]> = {};
    // Ek lookup (field ya lines ka column) ke options: target master ki rows, filter, parent prefix
    const build = (key: string, lookup: string, where: FieldDefWhere, scoped: boolean) => {
      const target = MASTERS[lookup];
      const rows = (scoped ? (scopedRows[key] ?? []) : rowsOf(lookup)).filter((r) => (lookup !== def.key || r.id !== selectedId) && matchWhere(where, r));
      // Child master ho (jaise Sub Group) to label me parent code bhi: "AG01 / SG01 — Cash-in-Hand"
      const pf = target.parent && target.fields.find((x) => x.name === target.parent!.field);
      const parents = pf ? rowsOf(pf.lookup!) : [];
      const pTarget = pf ? MASTERS[pf.lookup!] : null;
      out[key] = rows.map((r) => {
        const par = pf ? parents.find((p) => p.id === r[pf.name]) : null;
        const prefix = par && pTarget ? `${par[pTarget.labelFields[0]]} / ` : "";
        const code = String(r[target.labelFields[0]] ?? "");
        const name = String(r[target.labelFields[1]] ?? "");
        const parentDetail = par && pTarget ? `${pTarget.title}: ${recordTitle(pTarget, par)}` : "";
        const attributes = [r.type, r.category, r.glType, r.role].filter((v) => typeof v === "string" && v).join(" · ");
        const searchText = Object.entries(r).filter(([k, v]) => !["id", "createdAt", "updatedAt"].includes(k) && ["string", "number", "boolean"].includes(typeof v)).map(([, v]) => String(v)).join(" ");
        return { value: String(r.id), label: `${prefix}${recordTitle(target, r)}`, short: code, code, name, detail: [parentDetail, attributes].filter(Boolean).join(" · "), searchText, isActive: typeof r.isActive === "boolean" ? r.isActive : true };
      });
    };
    for (const f of def.fields) {
      if (f.type === "lookup") build(f.name, f.lookup!, f.lookupWhere, f.lookupScope === "record");
      if (f.type === "lines") for (const c of f.lines!.columns) if (c.type === "lookup") build(`${f.name}.${c.name}`, c.lookup!, c.lookupWhere, false);
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [def, items, lookupRows, scopedRows, selectedId]);

  // ---- load ----
  useEffect(() => {
    let live = true;
    initialUserAction.current = false;
    const lineLookups = def.fields.flatMap((f) => (f.type === "lines" ? f.lines!.columns.filter((c) => c.type === "lookup").map((c) => c.lookup!) : []));
    const keys = [...new Set([...def.fields.filter((f) => f.type === "lookup" && f.lookupScope !== "record").map((f) => f.lookup!), ...lineLookups, ...(def.loads ?? [])])].filter((k) => k !== def.key);
    Promise.all([api.list(companyId), ...keys.map((k) => masterApi(k).list(companyId))])
      .then(([own, ...rest]) => {
        if (!live) return;
        const ordered = sortRows(def, own);
        setItems(ordered);
        setLookupRows(Object.fromEntries(keys.map((k, i) => [k, rest[i]])));
        flash(`Loaded ${own.length} record(s)`, "info");
        if (!initialUserAction.current) {
          showView((initialRecordId == null ? ordered[0] : ordered.find((row) => row.id === initialRecordId)) ?? null);
          setTimeout(() => focusForm(), 50);
        }
      })
      .catch((e: Error) => live && flash(e.message, "err"));
    return () => { live = false; };
  }, [companyId, def, api, firstField, initialRecordId]);

  // A record made with Ctrl+M from one of this form's reference fields joins the options before the field is set to it.
  useOnMasterChanged(async (key) => {
    if (key !== def.key && !(key in lookupRows)) return;
    const rows = await masterApi(key).list(companyId);
    flushSync(() => { if (key === def.key) setItems(sortRows(def, rows)); else setLookupRows((p) => ({ ...p, [key]: rows })); });
  });

  // Company screen par: Retained Earnings GL ke options us company ke ledgers se aate hain jo select hai (header wali nahi)
  useEffect(() => {
    const fields = def.fields.filter((f) => f.lookupScope === "record");
    if (!fields.length) return;
    if (selectedId == null) { setScopedRows({}); return; }
    let live = true;
    Promise.all(fields.map((f) => masterApi(f.lookup!).list(selectedId).then((rows) => [f.name, rows] as const)))
      .then((e) => live && setScopedRows(Object.fromEntries(e))).catch((e: Error) => { if (live) flash(e.message, "err", "Could not load the list"); });
    return () => { live = false; };
  }, [selectedId, def]);

  useEffect(() => { if (externalMessage) flash(externalMessage.text, "info"); }, [externalMessage]);
  useEffect(() => { dirtyRef.current = dirty; });
  useEffect(() => setStatus({ mode, count: items.length, shown: filtered.length, message: msg.text, kind: msg.kind }), [mode, items.length, filtered.length, msg, setStatus]);

  // ---- mode transitions ----
  const resetToNew = () => {
    const start = withLastParents(companyId, def, emptyForm(def), rowsOf);
    const filled = withProductGLDefaults(start, {}, true);
    setInherited(filled);
    setSelectedId(null); setMode("new"); setForm(filled); setErrors({});
    setTimeout(() => focusField(firstField), 0);
  };

  // Unsaved changes guard: Save / Discard / Stay
  const guard = (action: () => void) => {
    if (!dirty) return action();
    const stay = () => { setDialog(null); setTimeout(() => focusField(firstField), 0); };
    setDialog({
      title: "Discard changes?",
      body: "This form has unsaved changes.",
      variant: "warning",
      buttons: [
        { label: "Save", kind: "primary", onClick: () => { setDialog(null); void save(); } },
        { label: "Discard", kind: "danger", onClick: () => { setDialog(null); action(); } },
        { label: "Stay", kind: "neutral", autoFocus: true, onClick: stay },
      ],
      onCancel: stay,
    });
  };

  const select = (id: number) => guard(() => {
    const r = items.find((i) => i.id === id);
    if (!r) return;
    showView(r);
  });

  const moveSel = (dir: 1 | -1) => {
    if (!filtered.length) return;
    const i = filtered.findIndex((x) => x.id === selectedId);
    const n = i < 0 ? (dir === 1 ? 0 : filtered.length - 1) : Math.min(Math.max(i + dir, 0), filtered.length - 1);
    if (filtered[n].id !== selectedId) select(filtered[n].id);
  };

  const newRec = () => { initialUserAction.current = true; guard(resetToNew); };
  const copyRec = () => {
    if (!selected) return;
    initialUserAction.current = true;
    guard(() => {
      codeTouched.current = false; autoRef.current = ""; setAutoCode(""); setCodeHint("");
      setInherited(null); setSelectedId(null); setMode("new"); setForm(copyMasterForm(def, selected, items)); setErrors({});
      setTimeout(() => focusField(firstField), 0);
    });
  };
  const clear = () => { initialUserAction.current = true; return guard(resetToNew); };
  const edit = () => { if (mode === "view" && selected) { initialUserAction.current = true; setMode("edit"); setErrors({}); setTimeout(() => focusField(firstField), 0); } };
  const cancelEdit = () => guard(() => {
    if (!selected) return;
    setMode("view"); setForm(toForm(def, selected)); setErrors({}); focusForm();
  });

  // ---- save / update ----
  const persist = async (payload: Record<string, unknown>): Promise<boolean> => {
    if (savingRef.current) return false; // double-submit roko
    savingRef.current = true; setSaving(true);
    const wasEdit = mode === "edit" && selectedId != null;
    try {
      // The ledger of a billing term, or the purchase / sales ledger of a product, is being changed while transactions already carry the old one:
      // ask what should happen to them (Cancel / Reassign, then Upcoming only / All till date)
      let reassign: "ALL" | "UPCOMING" | undefined, reassignSales: "ALL" | "UPCOMING" | undefined;
      const before = wasEdit ? items.find((i) => i.id === selectedId) : undefined;
      const isTerm = def.key === "purchase-terms" || def.key === "sales-terms", isProduct = def.key === "products";
      type Side = { kind: "PURCHASE_TERM" | "SALES_TERM" | "PRODUCT_PURCHASE" | "PRODUCT_SALES"; field: string; noun: string; from: number | null; to: number | null; set: (v: "ALL" | "UPCOMING") => void };
      const sides: Side[] = [];
      if (before && isTerm) sides.push({ kind: def.key === "purchase-terms" ? "PURCHASE_TERM" : "SALES_TERM", field: "General Ledger", noun: "term", from: (before.generalLedgerId as number | null) ?? null, to: (payload.generalLedgerId as number | null) ?? null, set: (v) => { reassign = v; } });
      if (before && isProduct) {
        const asset = before.type === "FIXED_ASSET";
        sides.push({ kind: "PRODUCT_PURCHASE", field: asset ? "Asset Ledger" : "Purchase Ledger", noun: "product", from: ((asset ? before.assetGLId : before.purchaseGLId) as number | null) ?? null, to: ((asset ? payload.assetGLId : payload.purchaseGLId) as number | null) ?? null, set: (v) => { reassign = v; } });
        sides.push({ kind: "PRODUCT_SALES", field: "Sales Ledger", noun: "product", from: (before.salesGLId as number | null) ?? null, to: (payload.salesGLId as number | null) ?? null, set: (v) => { reassignSales = v; } });
      }
      for (const sd of sides) {
        if (!sd.from || !sd.to || sd.from === sd.to) continue;
        const impact = await ledgerReassignApi.impact(companyId, sd.kind, selectedId!);
        if (impact.documents === 0) continue;
        const gls = await masterApi("general-ledger").list(companyId);
        const nameOf = (id: number) => { const g = gls.find((x) => x.id === id); return g ? `${g.code} — ${g.name}` : `#${id}`; };
        const choice = await askLedgerChange(dlg, { masterLabel: recordLabel(def, before!), field: sd.field, noun: sd.noun, oldLedger: nameOf(sd.from), newLedger: nameOf(sd.to), impact });
        if (!choice) { flash("Ledger change cancelled. Nothing was saved.", "info"); return false; }
        sd.set(choice);
      }
      const rec = wasEdit ? await api.update(selectedId!, companyId, payload, userId, reassign, reassignSales) : await api.create(companyId, payload, userId);
      if (!wasEdit) rememberCreated(companyId, def, rec);
      const ledgerJob = (rec as { ledgerJob?: { id: number } }).ledgerJob;
      if (ledgerJob) window.dispatchEvent(new CustomEvent("namo:ledger-job", { detail: ledgerJob.id })); // the progress box opens (LedgerJobWatcher)
      setItems((prev) => sortRows(def, [...prev.filter((i) => i.id !== rec.id), rec]));
      showView(rec);
      flash(`${wasEdit ? "Updated" : "Saved"} ${recordLabel(def, rec)}`, "ok");
      if (def.refreshContext) onContextChanged();
      focusForm();
      return true;
    } catch (e) {
      if (codeLocked && !wasEdit && e instanceof ApiError && e.field === "code") setRenumber((n) => n + 1); // the number was taken meanwhile: get the next one
      if (e instanceof ApiError && e.field && def.fields.some((f) => f.name === e.field)) {
        setErrors({ [e.field]: e.message });
        setTimeout(() => focusField(e.field!), 0);
      }
      flash((e as Error).message, "err"); // typed data form me hi rehta hai
      return false;
    } finally {
      savingRef.current = false; setSaving(false);
    }
  };

  const save = async (): Promise<boolean> => {
    if (mode === "view") return false;
    const errs = validate(def, form, items, mode === "edit" ? selectedId : null, mode);
    const first = def.fields.find((f) => errs[f.name]);
    if (first) {
      setErrors(errs);
      flash("Please correct the highlighted fields.", "warn");
      focusField((def.fields.find((f) => errs[f.name] && f.name !== "code") ?? first).name);
      return false;
    }
    const payload = toPayload(def, form, mode);
    const w = def.warnOnChange;
    if (mode === "edit" && selected && w && String(selected[w.field] ?? "") !== String(payload[w.field] ?? "") && (selected[w.countKey] ?? 0) > 0) {
      const n = selected[w.countKey];
      const cl = def.counts?.find((c) => c.key === w.countKey)?.label ?? "child record(s)";
      setDialog({
        title: `Change ${def.fields.find((f) => f.name === w.field)?.label}?`,
        body: `${recordLabel(def, selected)} has ${n} ${cl}. ${w.text}`,
        variant: "warning",
        buttons: [
          { label: "Cancel", kind: "neutral", autoFocus: true, onClick: () => setDialog(null) },
          { label: "Change", kind: "danger", onClick: () => { setDialog(null); void persist(payload); } },
        ],
      });
      return false;
    }
    return persist(payload);
  };

  // ---- delete ----
  const askDelete = () => {
    if (mode !== "view" || !selected) return;
    if (def.noDelete) return flash(def.noDelete, "err", "Cannot delete");
    const blocker = def.trash ? undefined : def.counts?.find((c) => (selected[c.key] ?? 0) > 0);
    if (blocker) return flash(`Cannot delete: ${selected[blocker.key]} ${blocker.label} linked to this ${def.singular}.`, "err", "Cannot delete");
    const target = selected;
    setDialog({
      title: def.trash ? `Move ${def.singular} to Trash?` : `Delete ${def.singular}?`,
      body: <><span className="font-mono font-semibold">{recordTitle(def, target)}</span><br /><span className="text-slate-600">{def.trash
        ? "It is hidden with all its data. You can restore it from Company Trash for 30 days; after that it is deleted permanently."
        : "This cannot be undone."}</span></>,
      buttons: [
        { label: "Cancel", kind: "neutral", autoFocus: true, onClick: () => setDialog(null) },
        {
          label: def.trash ? "Move to Trash" : "Delete", kind: "danger",
          onClick: async () => {
            setDialog(null);
            try {
              await api.remove(target.id, companyId, userId);
              const remaining = items.filter((i) => i.id !== target.id);
              setItems(remaining);
              showView(remaining[0] ?? null);
              flash(def.trash ? `Moved ${recordLabel(def, target)} to Trash` : `Deleted ${recordLabel(def, target)}`, "ok");
              if (def.refreshContext) onContextChanged();
            } catch (e) { flash((e as Error).message, "err"); }
          },
        },
      ],
    });
  };

  // ---- field validation ----
  const onBlurField = (name: string) => {
    if (mode === "view") return;
    const e = validate(def, form, items, mode === "edit" ? selectedId : null, mode);
    setErrors((prev) => ({ ...prev, [name]: e[name] }));
  };
  // Suggest: ek field chunte hi doosra auto-bharo (sirf NEW mode; user baad me badal sakta hai)
  const suggested = (f: FormState): FormState => {
    const sg = def.suggest;
    if (!sg || mode !== "new" || f[sg.from] === form[sg.from] || f[sg.from] === "") return f;
    let id: unknown = f[sg.from];
    let row: Row | undefined;
    for (const hop of sg.hops) {
      row = rowsOf(hop.master).find((r) => String(r.id) === String(id));
      if (!row) return f;
      id = hop.via ? row[hop.via] : null;
    }
    const v = sg.map[String(row![sg.attr])];
    return v ? { ...f, [sg.target]: v } : f;
  };

  const onChangeForm = (raw: FormState) => {
    if (codeSpecOf && mode === "new" && raw.code !== form.code) codeTouched.current = !!raw.code && raw.code !== autoRef.current; // typing a code takes over; clearing it hands it back to the rule
    const f = withProductGLDefaults(suggested(raw));
    const next: Errors = { ...errors };
    for (const k of Object.keys(f)) if (f[k] !== form[k]) delete next[k]; // typing shuru, purana error hatao
    setForm(f); setErrors(next);
  };

  // ---- suggest the code of a new record (needs the parent / name / type the rule uses; follows them until the user types a code) ----
  const parentVal = codeSpecOf?.parentField ? String(form[codeSpecOf.parentField] ?? "") : "";
  const nameVal = codeSpecOf?.nameField ? String(form[codeSpecOf.nameField] ?? "") : "";
  const typeVal = codeSpecOf?.typeField ? String(form[codeSpecOf.typeField] ?? "") : "";
  const codeEmpty = !form.code;
  useEffect(() => {
    if (!codeSpecOf || mode !== "new") { setCodeHint(""); setAutoCode(""); autoRef.current = ""; codeTouched.current = false; return; }
    if (!ruleLocked && codeTouched.current && !codeEmpty) return;
    let stale = false;
    const timer = setTimeout(async () => {
      try {
        const r = await codeRulesApi.suggest(companyId, def.key, { parentId: parentVal ? Number(parentVal) : null, name: nameVal, type: typeVal });
        if (stale) return;
        const prev = autoRef.current;
        setCodeTooLong(!!r.tooLong);
        autoRef.current = r.code ?? ""; setAutoCode(r.code ?? "");
        setForm((f) => (ruleLocked && !r.tooLong ? (f.code === (r.code ?? "") ? f : { ...f, code: r.code ?? "" }) : codeTouched.current && f.code ? f : f.code === (r.code ?? "") || (f.code && f.code !== prev) ? f : { ...f, code: r.code ?? "" }));
        setCodeHint(r.code ? (ruleLocked ? "Set by Code Numbering." : "Suggested by the numbering rule; type a code to use your own.") : r.mode === "SUGGESTED" ? (r.reason ?? "") : "");
      } catch { if (!stale) setCodeHint(""); }
    }, 250);
    return () => { stale = true; clearTimeout(timer); };
  }, [codeSpecOf, mode, selectedId, companyId, def.key, parentVal, nameVal, typeVal, codeEmpty, ruleLocked, renumber]);

  // ---- search box keys ----
  const onSearchKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") { e.preventDefault(); moveSel(1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); moveSel(-1); }
    else if (e.key === "Enter") { e.preventDefault(); if (selectedId == null && filtered[0]) select(filtered[0].id); focusForm(); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); focusForm(); }
  };

  // ---- global shortcuts (ek hi listener, latest handlers ref se) ----
  const tabNames = tabsOf(def, form, mode);
  const moveTab = (dir: 1 | -1) => {
    if (tabNames.length < 2) return;
    const i = Math.max(0, tabNames.indexOf(tab));
    const n = tabNames[(i + dir + tabNames.length) % tabNames.length];
    setTab(n);
    setTimeout(() => q("[data-tabpane] [data-nav]")?.focus(), 40);
  };

  const returnToView = () => guard(() => {
    const prior = items.find((item) => item.id === (selectedId ?? returnToViewId.current));
    showView(prior ?? items[0] ?? null);
    focusForm();
  });
  const H = useRef({ save, newRec, copyRec, edit, askDelete, moveSel, cancelEdit, clear, moveTab, returnToView, mode, dirty, dialogOpen: false, help: false });
  H.current = { save, newRec, copyRec, edit, askDelete, moveSel, cancelEdit, clear, moveTab, returnToView, mode, dirty, dialogOpen: !!dialog, help };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const h = H.current;
      if (h.dialogOpen) return;
      if (h.help) { if (e.key === "Escape" || e.key === "F1") { e.preventDefault(); setHelp(false); } return; }
      const k = e.key, kl = k.toLowerCase(), ctrl = e.ctrlKey || e.metaKey;
      const t = e.target as HTMLElement;
      const typing = t.tagName === "INPUT" || t.tagName === "TEXTAREA";
      if (ctrl && kl === "s") { e.preventDefault(); void h.save(); }
      else if ((ctrl && kl === "n") || k === "F3") { e.preventDefault(); h.newRec(); }
      else if (e.altKey && !ctrl && kl === "c") { e.preventDefault(); h.copyRec(); }
      else if (k === "F2") { e.preventDefault(); h.edit(); }
      else if ((ctrl && k === "Delete") || (e.altKey && kl === "d")) { e.preventDefault(); h.askDelete(); }
      else if (k === "F4" || (ctrl && kl === "f") || (k === "/" && !typing)) { e.preventDefault(); searchRef.current?.focus(); }
      else if (ctrl && k === "ArrowDown") { e.preventDefault(); h.moveSel(1); }
      else if (ctrl && k === "ArrowUp") { e.preventDefault(); h.moveSel(-1); }
      else if (ctrl && (k === "ArrowRight" || k === "ArrowLeft")) { e.preventDefault(); h.moveTab(k === "ArrowRight" ? 1 : -1); }
      else if (k === "F1" || (k === "?" && !typing)) { e.preventDefault(); setHelp(true); }
      else if (e.altKey && k === "1") { e.preventDefault(); q("[data-zone=sidebar] button[data-sb]")?.focus(); }
      else if (e.altKey && k === "2") { e.preventDefault(); q("[data-zone=form] [data-nav]")?.focus(); }
      else if (e.altKey && k === "3") { e.preventDefault(); (q("[data-zone=list] [data-row][aria-selected=true]") ?? q("[data-zone=list] [data-row]") ?? searchRef.current)?.focus(); }
      else if (k === "Escape") {
        if (h.mode === "edit") h.cancelEdit();
        else if (h.mode === "new") h.returnToView();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <>
      <main className="flex-1 min-w-0 overflow-y-auto">
        <div className="px-4 pt-3">
          <h1 className="text-[22px] font-semibold">{def.title}</h1>
          <div className="double-rule mt-1" />
        </div>
        <MasterForm
          hints={codeHint ? { code: codeHint } : undefined} lockedFields={codeLocked ? ["code"] : undefined} def={def} companyId={companyId} mode={mode} form={form} setForm={onChangeForm} errors={errors} onBlurField={onBlurField}
          selected={selected} dirty={dirty} saving={saving} lookups={lookups} calendar={calendar} tab={tab} onTab={setTab}
          actions={{ save: () => void save(), clear, edit, del: askDelete, newRec, copy: copyRec, cancel: cancelEdit }}
        />
      </main>
      <MasterList
        def={def} items={filtered} total={items.length} selectedId={mode === "new" ? null : selectedId}
        search={search} onSearch={setSearch} onSelect={select} searchRef={searchRef} onSearchKeyDown={onSearchKey} lookups={lookups} onDeleteSelected={askDelete}
      />
      {dialog && <Dialog spec={dialog} onClose={() => setDialog(null)} />}
      {help && <ShortcutsOverlay onClose={() => setHelp(false)} />}
    </>
  );
}
