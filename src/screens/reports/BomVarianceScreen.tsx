import { useCallback, useEffect, useState } from "react";
import { bomApi, type BomVarianceRow } from "../../api";
import { groupIN } from "../../components/purchase/Bits";
import { adToBs } from "../../lib/nepaliDate";
import { Report, type Props } from "./StockAnalysisScreens";

// BOM vs actual: for each production run, what the BOM asked for against what was issued less returned.
export default function BomVarianceScreen(p: Props & { branchId: number; onOpenSource: (screen: string, id: number) => void }) {
  const today = new Date().toISOString().slice(0, 10);
  const [from, setFrom] = useState(p.fyStart || today);
  const [to, setTo] = useState(p.fyEnd && p.fyEnd < today ? p.fyEnd : today);
  const [data, setData] = useState<BomVarianceRow[] | null>(null);
  const [err, setErr] = useState("");
  const load = useCallback(() => {
    setErr(""); setData(null);
    bomApi.variance(p.companyId, p.branchId, from, to).then(setData, (e: Error) => setErr(e.message));
  }, [p.companyId, p.branchId, from, to]);
  useEffect(load, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { p.dirtyRef.current = false; }, [p.dirtyRef]);
  const qty = (n: number) => groupIN(String(n));
  const rows = data ?? [];
  return (
    <Report p={p} l={{ from, to, setFrom, setTo, data, err, load }} title="BOM vs Actual" file="bom-vs-actual" filters={null}
      note="Difference = actual − planned. A plus means more material was used." left={4}
      head={["Date", "Issue", "Finished product", "Material", "To make", "Made", "Unit", "Planned", "Actual", "Difference", "Value"]}
      rows={rows.map((r) => ({
        key: `${r.issueId}-${r.materialId}`, open: () => p.onOpenSource("stock-issue", r.issueId),
        cells: [p.calendar === "BS" ? adToBs(r.date) ?? r.date : r.date, r.issueNumber, `${r.productCode} · ${r.productName} (${r.bomName})`, `${r.materialCode} · ${r.materialName}`,
          qty(r.toMake), r.made === null ? "—" : qty(r.made), r.unit, qty(r.planned), qty(r.actual), qty(r.difference), r.value === null ? "—" : groupIN(r.value.toFixed(2))],
      }))}
      total={["Total", "", "", "", "", "", "", "", "", "", groupIN(rows.reduce((a, r) => a + (r.value ?? 0), 0).toFixed(2))]} />
  );
}
