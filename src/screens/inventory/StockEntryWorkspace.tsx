import { useMemo } from "react";
import { ArrowRightLeft, ClipboardCheck, Flame, PackageCheck, PackageMinus, SlidersHorizontal, Undo2 } from "lucide-react";
import { stockEntryApi, type PLookups, type StockEntryRow, type StockEntryType } from "../../api";
import { Pill } from "../../components/purchase/Bits";
import DocWorkspace, { type DocWorkspaceConfig } from "../../components/purchase/DocWorkspace";
import StockEntryEntry, { STOCK_ENTRY_OPTIONS, TYPE_TEXT, reasonLabel, type StockForm } from "./StockEntryScreen";
import { toPLookups, type SalesScreenProps } from "../sales/SalesInvoiceScreen";

// Stock Transfer / Stock Adjustment: a tab strip with the list first and one tab per entry being keyed in or viewed.
export default function StockEntryWorkspace(p: SalesScreenProps & { type: StockEntryType }) {
  const T = TYPE_TEXT[p.type], transfer = p.type === "TRANSFER";
  const cfg = useMemo<DocWorkspaceConfig<StockForm, StockEntryRow, PLookups>>(() => ({
    plural: p.type === "FINISHED_GOODS" ? "Finished goods receipts" : `${T.title}s`, singular: T.singular, tabsLabel: `${T.title} tabs`, icon: transfer ? <ArrowRightLeft size={20} /> : p.type === "ADJUSTMENT" ? <SlidersHorizontal size={20} /> : p.type === "PHYSICAL" ? <ClipboardCheck size={20} /> : p.type === "ISSUE" ? <PackageMinus size={20} /> : p.type === "ISSUE_RETURN" ? <Undo2 size={20} /> : p.type === "FINISHED_GOODS" ? <PackageCheck size={20} /> : <Flame size={20} />,
    grid: "grid-cols-[130px_108px_minmax(200px,2fr)_120px_70px_112px]", minWidth: "min-w-[760px]",
    columns: [
      { header: "No", cell: (r) => <span className="font-mono text-[13px] font-semibold text-cobalt-800">{r.entryNumber}</span> },
      { header: "Date", align: "right", cell: (r, dateText) => <span className="tabular-nums text-slate-600">{dateText(r.entryDate)}</span> },
      { header: transfer ? "From → To" : "Location", cell: (r) => <span className="text-slate-600">{transfer ? `${r.locationName ?? "No location"} → ${r.toLocationName ?? "—"}` : r.locationName ?? "No location"}</span> },
      { header: p.type === "PHYSICAL" ? "Counted qty" : transfer || p.type === "FINISHED_GOODS" ? "Total qty" : p.type === "ADJUSTMENT" ? "Adjustment" : T.takenBy, align: transfer || p.type === "FINISHED_GOODS" || p.type === "PHYSICAL" ? "right" : undefined, cell: (r) => transfer || p.type === "FINISHED_GOODS" || p.type === "PHYSICAL"
        ? <span className="tabular-nums text-ink">{Number(r.totalQty)}</span>
        : p.type === "ADJUSTMENT" ? <span className="text-slate-600">{r.direction === "INCREASE" ? "+" : "−"} {reasonLabel(r.reason)}</span>
        : <span className="text-slate-600">{r.issuedTo ?? "—"}</span> },
      { header: "Lines", align: "right", cell: (r) => <span className="tabular-nums text-slate-600">{r.lineCount}</span> },
      { header: "Status", cell: (r) => <Pill text={r.status} tone={r.status === "CONFIRMED" ? "green" : r.status === "REVERSED" ? "amber" : "slate"} /> },
    ],
    numberOf: (r) => r.entryNumber, stateOf: (r) => r.status, deletableStates: ["DRAFT"],
    cannotDeleteText: (no) => `${no} is confirmed; reverse it instead of deleting it.`,
    statusOptions: STOCK_ENTRY_OPTIONS, searchPlaceholder: "Search by number, remarks or recipient…  (/)",
    get: (id, companyId) => stockEntryApi.get(id, companyId),
    loadLookups: async (companyId) => toPLookups(await stockEntryApi.lookups({ companyId, branchId: p.branchId, entryType: p.type, userId: p.userId })),
    list: (q) => stockEntryApi.list({ ...q, entryType: p.type }),
    remove: (id, companyId, userId) => stockEntryApi.remove(id, companyId, userId),
  }), [p.branchId, p.userId, p.type, transfer, T.singular, T.title]);
  return <DocWorkspace cfg={cfg} ctx={p} renderEntry={(e) => <StockEntryEntry {...p} {...e} />} />;
}
