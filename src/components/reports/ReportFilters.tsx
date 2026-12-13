import { DateInput } from "../DateInput";
import { isValidAd } from "../../lib/nepaliDate";

export interface ReportMasterOption { value: string | number; label: string }
export interface ReportMasterFilter { key: string; label: string; options: ReportMasterOption[]; placeholder?: string }
export interface ReportFilterValues { from: string; to: string; masters: Record<string, string> }

export function emptyReportFilters(from = "", to = ""): ReportFilterValues {
  return { from, to, masters: {} };
}

export function reportFilterError(filters: ReportFilterValues): string {
  if (filters.from && (!isValidAd(filters.from) || filters.from.startsWith("?"))) return "Enter a valid start date.";
  if (filters.to && (!isValidAd(filters.to) || filters.to.startsWith("?"))) return "Enter a valid end date.";
  if (filters.from && filters.to && filters.from > filters.to) return "Start date must be on or before end date.";
  return "";
}

export function ReportFilters({ value, calendar, masters, onChange, onApply, onReset, busy = false }: {
  value: ReportFilterValues; calendar: "BS" | "AD"; masters: ReportMasterFilter[];
  onChange: (value: ReportFilterValues) => void; onApply: () => void; onReset: () => void; busy?: boolean;
}) {
  const error = reportFilterError(value);
  const set = (patch: Partial<ReportFilterValues>) => onChange({ ...value, ...patch });
  const setMaster = (key: string, selected: string) => onChange({ ...value, masters: { ...value.masters, [key]: selected } });
  return (
    <form className="flex shrink-0 flex-wrap items-end gap-x-3 gap-y-2 border-b border-slate-200 bg-slate-50 px-5 py-2.5" onSubmit={(e) => { e.preventDefault(); if (!error && !busy) onApply(); }}>
      <label className="w-36 text-[12px] font-medium text-slate-600">From ({calendar})
        <DateInput fieldName="report.from" value={value.from} onChange={(from) => set({ from })} calendar={calendar} hasError={!!error && (error.includes("start") || error.includes("on or before"))} onBlurField={() => {}} />
      </label>
      <label className="w-36 text-[12px] font-medium text-slate-600">To ({calendar})
        <DateInput fieldName="report.to" value={value.to} onChange={(to) => set({ to })} calendar={calendar} hasError={!!error && (error.includes("end") || error.includes("on or before"))} onBlurField={() => {}} />
      </label>
      {masters.map((filter) => (
        <label key={filter.key} className="min-w-36 max-w-56 text-[12px] font-medium text-slate-600">{filter.label}
          <select aria-label={filter.label} value={value.masters[filter.key] ?? ""} onChange={(e) => setMaster(filter.key, e.target.value)} className="input mt-0.5 h-8 w-full text-[12px]">
            <option value="">{filter.placeholder ?? `All ${filter.label.toLowerCase()}`}</option>
            {filter.options.map((option) => <option key={option.value} value={String(option.value)}>{option.label}</option>)}
          </select>
        </label>
      ))}
      {error && <span role="alert" className="w-full text-[11px] text-rose-700">{error}</span>}
      <div className="ml-auto flex gap-2">
        <button type="button" className="btn" disabled={busy} onClick={onReset}>Reset</button>
        <button type="submit" className="btn btn-primary" disabled={busy || !!error}>{busy ? "Loading…" : "Show report"}</button>
      </div>
    </form>
  );
}
