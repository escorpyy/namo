import { useEffect, useState } from "react";
import { codeSpec } from "../../shared/codeRules";
import { codeRulesApi } from "../api";

// A master whose Code Numbering rule the company has saved as Suggested numbers itself: its code cell is read-only.
export function useCodeLock(companyId: number, key: string): boolean {
  const id = `${companyId}:${key}`;
  const [lockedId, setLockedId] = useState("");
  useEffect(() => {
    if (!codeSpec(key)) return;
    let live = true;
    codeRulesApi.list(companyId)
      .then((rules) => { if (live) setLockedId(rules.some((r) => r.key === key && !r.isDefault && r.mode === "SUGGESTED") ? id : ""); })
      .catch(() => {});
    return () => { live = false; };
  }, [companyId, key, id]);
  return lockedId === id;
}
