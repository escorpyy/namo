// Click or keyboard focus marks one row of a report table as selected (styled in index.css), as in the Ledger report.
// One delegated listener covers every table.rpt, so report screens need no selection state of their own.
export function initReportRowSelection() {
  const select = (e: Event) => {
    const row = (e.target as Element | null)?.closest?.("table.rpt > tbody > tr");
    if (!row || row.hasAttribute("data-tone") && row.getAttribute("data-tone") !== "warn") return;
    row.closest("table")!.querySelectorAll("tr[data-rpt-selected]").forEach((other) => other.removeAttribute("data-rpt-selected"));
    row.setAttribute("data-rpt-selected", "");
  };
  document.addEventListener("click", select, true);
  document.addEventListener("focusin", select);
}
