import { useEffect, useState } from "react";
import { cashFlowClassesApi, type CashFlowAccounts } from "../../api";
import { CASH_FLOW_LABELS, classesFor, type CashFlowClass } from "../../../shared/cash-flow-class";

type Level = "group" | "subGroup" | "ledger";

export default function CashFlowClasses({ companyId, onChange }: { companyId: number; onChange: () => void }) {
  const [data, setData] = useState<CashFlowAccounts | null>(null), [error, setError] = useState("");
  const load = () => cashFlowClassesApi.get(companyId).then(setData).catch((e: Error) => setError(e.message));
  useEffect(() => { setData(null); load(); }, [companyId]);
  const save = async (level: Level, id: number, value: string) => {
    setError("");
    try { await cashFlowClassesApi.set(companyId, level, id, (value || null) as CashFlowClass | null); await load(); onChange(); }
    catch (e) { setError((e as Error).message); }
  };
  const row = (level: Level, item: { id: number; code: string; name: string; cashFlowClass: CashFlowClass | null }, type: string, depth: number) => (
    <tr key={`${level}${item.id}`} className="border-t">
      <td className={`py-1 pr-3 ${level === "group" ? "font-semibold" : ""}`} style={{ paddingLeft: 12 + depth * 20 }}>{item.name}<span className="ml-2 text-[10px] font-normal text-slate-500">{item.code}</span></td>
      <td className="py-1 pr-3 text-right">
        <select className="input h-7 w-60" aria-label={`Cash flow class of ${item.name}`} value={item.cashFlowClass ?? ""} onChange={(e) => save(level, item.id, e.target.value)}>
          <option value="">{level === "group" ? "Not set (use name rules)" : "Same as above"}</option>
          {classesFor(type).map((c) => <option key={c} value={c}>{CASH_FLOW_LABELS[c]}</option>)}
        </select>
      </td>
    </tr>
  );
  return <section className="mx-5 mt-3 max-h-96 overflow-auto rounded border bg-white">
    <p className="px-3 py-2 text-xs text-slate-500">Set a class on a group; set it on a subgroup or ledger only where it differs. Cash and equity accounts need no class.</p>
    {error && <p className="px-3 pb-2 text-sm text-rose-700">{error}</p>}
    {!data ? <p className="px-3 pb-2 text-xs text-slate-500">Loading…</p> : <table className="rpt w-full text-sm"><tbody>
      {data.groups.filter((g) => classesFor(g.type).length).flatMap((g) => {
        const ledgers = data.ledgers.filter((l) => l.accountGroupId === g.id && !l.isCashOrBank);
        return [
          row("group", g, g.type, 0),
          ...ledgers.filter((l) => !l.accountSubGroupId).map((l) => row("ledger", l, g.type, 1)),
          ...data.subGroups.filter((s) => s.accountGroupId === g.id).flatMap((s) => [row("subGroup", s, g.type, 1), ...ledgers.filter((l) => l.accountSubGroupId === s.id).map((l) => row("ledger", l, g.type, 2))]),
        ];
      })}
    </tbody></table>}
  </section>;
}
