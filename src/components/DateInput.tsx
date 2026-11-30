import { useEffect, useState } from "react";
import { adToBs, bsToAd, isValidAd } from "../lib/nepaliDate";

interface Props {
  fieldName: string;
  value: string; // AD "YYYY-MM-DD", "" ya "?<adhura text>" (invalid typing ka marker)
  onChange: (v: string) => void;
  calendar: "BS" | "AD";
  hasError: boolean;
  onBlurField: () => void;
  compact?: boolean; // grid cell: dusre calendar ka hint nahi
  disabled?: boolean;
  readOnly?: boolean;
}

// User apne preferred calendar (BS/AD) me type karta hai; form me hamesha AD jaata hai.
// Digits type karo, dots apne aap lagte hain (20820401 -> 2082.04.01). Screen par hamesha dot; form value AD "YYYY-MM-DD" hi rehta hai.
export const dotDate = (v: string) => v.replace(/-/g, ".");
export function DateInput({ fieldName, value, onChange, calendar, hasError, onBlurField, compact, disabled, readOnly }: Props) {
  const show = (v: string) => dotDate(v.startsWith("?") ? v.slice(1) : v === "" ? "" : calendar === "BS" ? (adToBs(v) ?? "") : v);
  const [text, setText] = useState(show(value));

  // Selection ya calendar toggle badalne par text dobara sync (typing ke dauran nahi)
  useEffect(() => {
    if (!value.startsWith("?")) setText(show(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, calendar]);

  // The dot after the year and the month appears as soon as that part is complete, so it is always on screen while typing.
  // Deleting a dot (Backspace right after it) also drops the digit before it, otherwise the dot would come straight back.
  const onInput = (raw: string) => {
    let d = raw.replace(/\D/g, "").slice(0, 8);
    if (raw.length < text.length && text.endsWith(".") && !raw.endsWith(".") && raw.replace(/\D/g, "") === text.replace(/\D/g, "")) d = d.slice(0, -1);
    const t = d.slice(0, 4) + (d.length >= 4 ? "." + d.slice(4, 6) : "") + (d.length >= 6 ? "." + d.slice(6, 8) : "");
    setText(t);
    if (t === "") return onChange("");
    const iso = t.replace(/\./g, "-");
    const ad = iso.length === 10 ? (calendar === "BS" ? bsToAd(iso) : isValidAd(iso) ? iso : null) : null;
    onChange(ad ?? "?" + t);
  };

  return (
    <div className="min-w-0">
      <input
        data-nav data-field={fieldName} autoComplete="off" inputMode="numeric" maxLength={10}
        placeholder="YYYY.MM.DD" value={text} disabled={disabled} readOnly={readOnly} aria-invalid={hasError} aria-label={`${fieldName} date (${calendar})`} title={text || `Date in ${calendar} calendar`}
        className={`fld min-w-0 tabular-nums ${compact ? "text-right" : ""} ${hasError ? "fld-err" : ""} ${disabled ? "bg-slate-100 text-slate-600" : readOnly ? "bg-slate-50" : ""}`}
        onChange={(e) => onInput(e.target.value)} onFocus={(e) => e.currentTarget.select()} onBlur={onBlurField}
      />
    </div>
  );
}
