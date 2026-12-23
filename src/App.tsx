import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import type { ContextData, StatusInfo } from "./types";
import { useDialog } from "./components/Dialog";
import { Header } from "./components/Header";
import { Sidebar } from "./components/Sidebar";
import { StatusBar } from "./components/StatusBar";
import { GlobalCalculator } from "./components/GlobalCalculator";
import { CommandPalette, type PaletteItem, type ReportPreset } from "./components/CommandPalette";
import { PALETTE_ALIASES } from "./lib/paletteAliases";
import { LedgerJobWatcher } from "./components/LedgerJobWatcher";
import { QuickCreateHost } from "./components/QuickCreate";
import MasterScreen from "./screens/MasterScreen";
import CodeNumberingScreen from "./screens/CodeNumberingScreen";
import NumberSeriesScreen from "./screens/NumberSeriesScreen";
import OpeningBalanceScreen from "./screens/OpeningBalanceScreen";
import OpeningBillScreen from "./screens/OpeningBillScreen";
import StockOpeningScreen from "./screens/StockOpeningScreen";
import CashBankVoucherWorkspace from "./screens/cashBank/CashBankVoucherWorkspace";
import JournalVoucherWorkspace from "./screens/accounting/JournalVoucherWorkspace";
import DayBookScreen from "./screens/reports/DayBookScreen";
import OutstandingScreen from "./screens/reports/OutstandingScreen";
import AgeingScreen from "./screens/reports/AgeingScreen";
import VatRegisterScreen from "./screens/reports/VatRegisterScreen";
import StockValuationScreen from "./screens/reports/StockValuationScreen";
import StockAgingScreen from "./screens/reports/StockAgingScreen";
import { SlowFastScreen, StockAdjustmentScreen } from "./screens/reports/StockAnalysisScreens";
import StockLedgerScreen from "./screens/reports/StockLedgerScreen";
import LedgerReportScreen from "./screens/reports/LedgerReportScreen";
import FinancialStatementScreen from "./screens/reports/FinancialStatementScreen";
import ChangesInEquityScreen from "./screens/reports/ChangesInEquityScreen";
import CashFlowScreen from "./screens/reports/CashFlowScreen";
import CashReportsScreen from "./screens/reports/CashReportsScreen";
import BankReconciliationScreen from "./screens/reports/BankReconciliationScreen";
import PurchaseRegisterScreen from "./screens/reports/PurchaseRegisterScreen";
import SalesRegisterScreen from "./screens/reports/SalesRegisterScreen";
import ReturnRegisterScreen from "./screens/reports/ReturnRegisterScreen";
import JournalRegisterScreen from "./screens/reports/JournalRegisterScreen";
import ReceiptPaymentRegisterScreen from "./screens/reports/ReceiptPaymentRegisterScreen";
import FinancialNoteRegisterScreen from "./screens/reports/FinancialNoteRegisterScreen";
import NfrsSmeReportingScreen from "./screens/reports/NfrsSmeReportingScreen";
import StatementTemplatesScreen from "./screens/reports/StatementTemplatesScreen";
import SalesInvoiceWorkspace from "./screens/sales/SalesInvoiceWorkspace";
import SalesChallanWorkspace from "./screens/sales/SalesChallanWorkspace";
import StockEntryWorkspace from "./screens/inventory/StockEntryWorkspace";
import { PurchaseReturnWorkspace, SalesReturnWorkspace } from "./screens/returns/ReturnsScreen";
import FinancialNoteWorkspace from "./screens/notes/FinancialNoteWorkspace";
import PurchaseBillWorkspace from "./screens/purchase/PurchaseBillWorkspace";
import PurchaseOrderWorkspace from "./screens/purchase/PurchaseOrderWorkspace";
import PurchaseChallanWorkspace from "./screens/purchase/PurchaseChallanWorkspace";
import ImportCostAssessmentWorkspace from "./screens/purchase/ImportCostAssessmentWorkspace";
import GLSetupScreen from "./screens/GLSetupScreen";
import NewCompanyScreen from "./screens/NewCompanyScreen";
import CompanyTrashScreen from "./screens/CompanyTrashScreen";
import CopyMasterScreen from "./screens/CopyMasterScreen";
import EntryControlScreen from "./screens/EntryControlScreen";
import KeyboardShortcutsScreen from "./screens/KeyboardShortcutsScreen";
import { READY_SCREEN_OPTIONS } from "./components/Sidebar";
import {
  dispatchScreenShortcut, findShortcutConflicts, getBrowserShortcutStorage, getShortcutActions,
  getShortcutCombination, readShortcutBindings, type ShortcutActionDefinition,
} from "./lib/keyboardShortcuts";
import { MASTERS } from "../shared/masters";
import type { OpenRequest } from "./lib/openRequest";

// Command palette (Ctrl+K): transactions, masters, and report screens. Report aliases all start with `r` so typing `r` is a fast report index.
const REPORT_SECTIONS = new Set([
  "Reports", "Inventory Reports", "FS — Financial Statements", "NFRS Reporting / SMEs",
]);
const PALETTE_ITEMS = READY_SCREEN_OPTIONS
  .filter((s) => s.section === "Transactions" || s.section === "Master" || REPORT_SECTIONS.has(s.section))
  .map((s) => ({ ...s, alias: PALETTE_ALIASES[s.id] }));

const todayInFiscalYear = (startDate: string, endDate: string) => {
  const d = new Date();
  const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const start = startDate || today, end = endDate || today;
  const date = today < start ? start : today > end ? end : today;
  return { from: date, to: date };
};

const SHORTCUT_ACTIONS = getShortcutActions(READY_SCREEN_OPTIONS);
const SHORTCUT_ACTION_BY_ID = new Map<string, ShortcutActionDefinition>(SHORTCUT_ACTIONS.map((action) => [action.id, action]));

export default function App() {
  const [ctx, setCtx] = useState<ContextData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [screen, setScreen] = useState("account-groups");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [companyId, setCompanyId] = useState(0);
  const [branchId, setBranchId] = useState(0);
  const [fyId, setFyId] = useState(0);
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("sb-collapsed") === "1");
  const [calendar, setCalendar] = useState<"BS" | "AD">(() => (localStorage.getItem("cal") as "BS" | "AD") ?? "BS");
  const [status, setStatus] = useState<StatusInfo>({ mode: "new", count: 0, shown: 0, message: "Loading…", kind: "info" });
  const [note, setNote] = useState<{ text: string; n: number } | null>(null);
  const [openReq, setOpenReq] = useState<(OpenRequest & { screen: string }) | null>(null);
  const [masterOpenReq, setMasterOpenReq] = useState<{ screen: string; recordId: number; n: number } | null>(null);
  const [reportIntent, setReportIntent] = useState<{ screenId: string; preset: ReportPreset; n: number } | null>(null);
  const [fromChallan, setFromChallan] = useState<{ id: number; n: number } | null>(null);
  const [salesFromChallan, setSalesFromChallan] = useState<{ id: number; n: number } | null>(null);
  const [returnFromInvoice, setReturnFromInvoice] = useState<{ id: number; n: number } | null>(null);
  const dirtyRef = useRef(false);
  const dlg = useDialog();
  const shortcutActionRef = useRef<(actionId: string) => void>(() => {});

  const pickDefaults = (c: ContextData["companies"][number]) => {
    setBranchId((c.branches.find((b) => b.isHeadOffice) ?? c.branches[0])?.id ?? 0);
    setFyId((c.fiscalYears.find((y) => y.isCurrent) ?? c.fiscalYears[0])?.id ?? 0);
  };

  // Company/Branch/Fiscal Year master me badlav ke baad header ke switcher refresh (screen reset nahi hoti)
  const sel = useRef({ companyId, branchId, fyId });
  sel.current = { companyId, branchId, fyId };
  const refreshCtx = useCallback(() => {
    api.context().then((d) => {
      if (!d.companies.length) return setError("Database me koi company nahi hai.");
      setCtx(d);
      const cur = sel.current;
      const co = d.companies.find((c) => c.id === cur.companyId);
      if (!co) { setCompanyId(d.companies[0].id); pickDefaults(d.companies[0]); return; }
      if (!co.branches.some((b) => b.id === cur.branchId)) setBranchId((co.branches.find((b) => b.isHeadOffice) ?? co.branches[0])?.id ?? 0);
      if (!co.fiscalYears.some((y) => y.id === cur.fyId)) setFyId((co.fiscalYears.find((y) => y.isCurrent) ?? co.fiscalYears[0])?.id ?? 0);
    }).catch((e: Error) => void dlg.error(e.message, { title: "Could not refresh the company list" }));
  }, [dlg]);

  const start = useCallback(() => {
    setError(null);
    api.context().then((d) => {
      if (!d.companies.length) return setError("Database me koi company nahi hai. `npm run db:seed` chalao.");
      setCtx(d); setCompanyId(d.companies[0].id); pickDefaults(d.companies[0]);
    }).catch((e: Error) => setError(e.message));
  }, []);
  useEffect(() => { start(); }, [start]);

  // The app cannot start: say why in a dialog; the page behind it only offers "Try again".
  useEffect(() => {
    if (!error) return;
    void dlg.error(
      <>
        <span className="block">{error}</span>
        <span className="mt-2 block text-[12px] text-slate-500">Checklist: .env me DATABASE_URL, <code>npm run db:push</code>, <code>npm run db:seed</code>, aur API (<code>npm run dev</code>) chal rahi ho.</span>
      </>,
      { title: "Cannot start NamoErp" },
    );
  }, [error, dlg]);

  const toggleSidebar = useCallback(() => setCollapsed((c) => { localStorage.setItem("sb-collapsed", c ? "0" : "1"); return !c; }), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") { e.preventDefault(); toggleSidebar(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggleSidebar]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "k") return;
      e.preventDefault(); // the browser would otherwise focus its address/search bar
      if (document.querySelector('[aria-modal="true"]:not([aria-label="Command palette"])')) return;
      setPaletteOpen((open) => !open);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const activeUserId = ctx?.user.id;
  useEffect(() => {
    if (activeUserId === undefined) return;
    const onCustomShortcut = (event: KeyboardEvent) => {
      if (event.repeat || event.isComposing) return;
      const target = event.target;
      if (target instanceof Element && target.closest("[data-shortcut-capture]")) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      const combination = getShortcutCombination(event);
      if (!combination) return;
      const bindings = readShortcutBindings(getBrowserShortcutStorage(), activeUserId, SHORTCUT_ACTIONS);
      if (findShortcutConflicts(bindings, SHORTCUT_ACTIONS).length) return;
      const binding = bindings.find((item) => item.combination === combination);
      if (!binding) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      shortcutActionRef.current(binding.actionId);
    };
    window.addEventListener("keydown", onCustomShortcut, true);
    return () => window.removeEventListener("keydown", onCustomShortcut, true);
  }, [activeUserId]);

  if (error) {
    return (
      <div className="h-full grid place-items-center">
        <div className="text-center">
          <p className="mb-3 text-slate-600">NamoErp could not start.</p>
          <button type="button" className="btn btn-primary" onClick={start}>Try again</button>
        </div>
      </div>
    );
  }
  if (!ctx) return (
    <div className="h-full grid place-items-center text-slate-500">
      <div className="flex flex-col items-center gap-3">
        <img src="/images/trishul-icon.webp" alt="" className="h-14 w-auto opacity-90" />
        <span>Loading…</span>
      </div>
    </div>
  );

  const co = ctx.companies.find((c) => c.id === companyId)!;
  // Unsaved grid / form data is lost by switching screen, company, branch or year, so each of those asks first.
  const okToLeave = async (message: string, title: string, confirmLabel: string) =>
    !dirtyRef.current || dlg.confirm(message, { title, variant: "warning", confirmLabel, cancelLabel: "Stay here" });

  const changeCompany = async (id: number) => {
    if (id === companyId) return;
    if (!(await okToLeave("Unsaved changes will be lost. Switch company anyway?", "Switch company?", "Switch company"))) return;
    setCompanyId(id);
    pickDefaults(ctx.companies.find((c) => c.id === id)!);
  };

  // A company was just created from the New Company screen: reload the list, switch to it and open the first useful screen.
  const onCompanyCreated = async (id: number, setup: "DEFAULT" | "BLANK") => {
    const d = await api.context();
    setCtx(d);
    setCompanyId(id);
    const created = d.companies.find((c) => c.id === id);
    if (created) pickDefaults(created);
    setScreen(setup === "DEFAULT" ? "gl-setup" : "account-groups");
  };

  const guarded = (fn: () => void) => async () => {
    if (!(await okToLeave("Unsaved changes will be lost. Continue?", "Discard unsaved changes?", "Continue"))) return;
    fn();
  };

  const navigate = async (id: string) => {
    if (id === screen) { setReportIntent(null); return; }
    if (!(await okToLeave("Unsaved changes will be lost. Leave this screen?", "Leave this screen?", "Leave screen"))) return;
    setReturnFromInvoice(null);
    setMasterOpenReq(null);
    setReportIntent(null);
    setScreen(id);
  };

  const selectPaletteItem = async (item: PaletteItem) => {
    if (item.reportPreset && item.screenId) {
      if (!(await okToLeave("Unsaved changes will be lost. Leave this screen?", "Leave this screen?", "Leave screen"))) return;
      setOpenReq(null);
      setMasterOpenReq(null);
      setReportIntent({ screenId: item.screenId, preset: item.reportPreset, n: Date.now() });
      setScreen(item.screenId);
      return;
    }
    if (item.recordId != null && item.screenId) {
      if (!(await okToLeave("Unsaved changes will be lost. Leave this screen?", "Leave this screen?", "Leave screen"))) return;
      setOpenReq(null);
      setReportIntent(null);
      setMasterOpenReq({ screen: item.screenId, recordId: item.recordId, n: Date.now() });
      setScreen(item.screenId);
      return;
    }
    void navigate(item.id);
  };

  shortcutActionRef.current = (actionId) => {
    const action = SHORTCUT_ACTION_BY_ID.get(actionId);
    if (!action) return;
    if (action.kind === "screen-key") dispatchScreenShortcut(action);
    else if (action.kind === "toggle-sidebar") toggleSidebar();
    else void navigate(action.target);
  };

  // Ctrl+Enter on a ledger report line: open the record behind it, in view mode, in its own workspace.
  const openSource = async (target: string, docId: number) => {
    if (!(await okToLeave("Unsaved changes will be lost. Leave this screen?", "Leave this screen?", "Leave screen"))) return;
    setOpenReq({ screen: target, docId, n: Date.now() });
    setReturnFromInvoice(null);
    setScreen(target);
  };
  const openRequest = openReq?.screen === screen ? openReq : null;
  const selectedCompany = ctx.companies.find((c) => c.id === companyId);
  const fiscalYears = [...(selectedCompany?.fiscalYears ?? [])].sort((a, b) => a.startDate.localeCompare(b.startDate));
  const selectedFyIndex = fiscalYears.findIndex((y) => y.id === fyId);
  const currentFy = fiscalYears.find((y) => y.id === fyId);
  const previousFy = selectedFyIndex > 0 ? fiscalYears[selectedFyIndex - 1] : undefined;

  return (
    <QuickCreateHost companyId={companyId} calendar={calendar}>
    <div className="h-full flex flex-col">
      <Header
        companies={ctx.companies} companyId={companyId} branchId={branchId} fyId={fyId} userName={ctx.user.name} calendar={calendar}
        onToggleSidebar={toggleSidebar} onCompany={changeCompany} onBranch={(id) => guarded(() => setBranchId(id))()} onFy={(id) => guarded(() => setFyId(id))()}
        onCalendar={(c) => { setCalendar(c); localStorage.setItem("cal", c); }}
      />
      <div className="app-body flex-1 min-h-0 flex">
        <Sidebar collapsed={collapsed} active={screen} onToggle={toggleSidebar} onNavigate={navigate} onNotify={(text) => { setNote({ text, n: Date.now() }); void dlg.info(text, { title: "Not available yet" }); }} />
        {/* key: screen ya company badalne par list reload + form reset */}
        {screen === "set-shortcuts" ? (
          <KeyboardShortcutsScreen key={`${screen}:${ctx.user.id}`} userId={ctx.user.id} dirtyRef={dirtyRef} screens={READY_SCREEN_OPTIONS} />
        ) : screen === "debit-note" || screen === "credit-note" ? (
          <FinancialNoteWorkspace
            key={`${screen}:${companyId}:${branchId}:${fyId}`} kind={screen === "credit-note" ? "CREDIT" : "DEBIT"}
            companyId={companyId} branchId={branchId} userId={ctx.user.id}
            branchName={co.branches.find((b) => b.id === branchId)?.name ?? "-"} fyCode={co.fiscalYears.find((y) => y.id === fyId)?.code ?? "-"}
            calendar={calendar} setStatus={setStatus} dirtyRef={dirtyRef} openRequest={openRequest}
          />
        ) : screen === "sales-returns" || screen === "purchase-returns" ? (
          (() => {
            const returnProps = {
              key: `${screen}:${companyId}:${branchId}:${fyId}`, companyId, branchId, userId: ctx.user.id,
              branchName: co.branches.find((b) => b.id === branchId)?.name ?? "-",
              fyCode: co.fiscalYears.find((y) => y.id === fyId)?.code ?? "-", calendar, setStatus, dirtyRef,
              openRequest, onOpenBill: (id: number) => void openSource("purchase-bills", id),
            };
            return screen === "sales-returns"
              ? <SalesReturnWorkspace {...returnProps} fromInvoice={returnFromInvoice} />
              : <PurchaseReturnWorkspace {...returnProps} />;
          })()
        ) : screen.startsWith("purchase-") && screen !== "purchase-terms" ? (() => {
          const k = `${screen}:${companyId}:${branchId}:${fyId}`;
          const pp = {
            companyId, branchId, userId: ctx.user.id, branchName: co.branches.find((b) => b.id === branchId)?.name ?? "-",
            fyCode: co.fiscalYears.find((y) => y.id === fyId)?.code ?? "-", calendar, setStatus, dirtyRef, externalMessage: note, openRequest,
            onOpenBill: (id: number) => void openSource("purchase-bills", id),
            onOpenAssessment: (id: number) => void openSource("purchase-import-assessments", id),
          };
          return screen === "purchase-orders" ? <PurchaseOrderWorkspace key={k} {...pp} />
            : screen === "purchase-challans" ? <PurchaseChallanWorkspace key={k} {...pp} onCreateBill={(id) => { setFromChallan({ id, n: Date.now() }); dirtyRef.current = false; setScreen("purchase-bills"); }} />
            : screen === "purchase-import-assessments" ? <ImportCostAssessmentWorkspace key={k} {...pp} />
            : <PurchaseBillWorkspace key={k} {...pp} fromChallan={fromChallan} />;
        })() : screen === "gl-setup" ? (
          <GLSetupScreen key={`${screen}:${companyId}`} companyId={companyId} userId={ctx.user.id} setStatus={setStatus} dirtyRef={dirtyRef} />
        ) : screen === "journal" ? (
          <JournalVoucherWorkspace
            key={`${screen}:${companyId}:${branchId}:${fyId}`} companyId={companyId} branchId={branchId} userId={ctx.user.id} companyName={co.name}
            branchName={co.branches.find((b) => b.id === branchId)?.name ?? "-"} fyCode={co.fiscalYears.find((y) => y.id === fyId)?.code ?? "-"}
            calendar={calendar} setStatus={setStatus} dirtyRef={dirtyRef} externalMessage={note} openRequest={openRequest}
          />
        ) : screen === "entry-control" ? (
          <EntryControlScreen key={`${screen}:${companyId}`} companyId={companyId} userId={ctx.user.id} setStatus={setStatus} dirtyRef={dirtyRef} />
        ) : screen === "inv-stock-ledger" || screen === "inv-stock-summary" || screen === "inv-stock-movement" ? (
          <StockLedgerScreen mode={screen === "inv-stock-summary" ? "summary" : screen === "inv-stock-movement" ? "movement" : "ledger"}
            key={`${screen}:${companyId}:${branchId}:${fyId}:${ctx.user.id}`} companyId={companyId} branchId={branchId} userId={ctx.user.id}
            branchName={co.branches.find((b) => b.id === branchId)?.name ?? "-"} fyCode={currentFy?.code ?? "-"}
            fyStart={currentFy?.startDate ?? ""} fyEnd={currentFy?.endDate ?? ""} calendar={calendar}
            setStatus={setStatus} dirtyRef={dirtyRef} onOpenSource={openSource}
          />
        ) : screen === "inv-slow-fast-moving" || screen === "inv-stock-adjustment-report" ? (() => {
          const rp = {
            companyId, branchId, branchName: co.branches.find((b) => b.id === branchId)?.name ?? "-", fyCode: currentFy?.code ?? "-",
            fyStart: currentFy?.startDate ?? "", fyEnd: currentFy?.endDate ?? "", calendar, setStatus, dirtyRef,
          };
          const k = `${screen}:${companyId}:${branchId}:${fyId}`;
          return screen === "inv-slow-fast-moving" ? <SlowFastScreen key={k} {...rp} /> : <StockAdjustmentScreen key={k} {...rp} onOpenSource={openSource} />;
        })() : screen === "inv-stock-aging" ? (
          <StockAgingScreen
            key={`${screen}:${companyId}:${branchId}:${fyId}`} companyId={companyId} branchId={branchId} branchName={co.branches.find((b) => b.id === branchId)?.name ?? "-"}
            fyCode={co.fiscalYears.find((y) => y.id === fyId)?.code ?? "-"} calendar={calendar} setStatus={setStatus} dirtyRef={dirtyRef}
          />
        ) : screen === "inv-stock-valuation" ? (
          <StockValuationScreen
            key={`${screen}:${companyId}:${branchId}:${fyId}`} companyId={companyId} branchId={branchId} branchName={co.branches.find((b) => b.id === branchId)?.name ?? "-"}
            fyCode={co.fiscalYears.find((y) => y.id === fyId)?.code ?? "-"} calendar={calendar} setStatus={setStatus} dirtyRef={dirtyRef}
          />
        ) : screen === "rpt-purchase" ? (
          <PurchaseRegisterScreen
            key={`${screen}:${companyId}:${branchId}:${fyId}:${ctx.user.id}`} companyId={companyId} branchId={branchId} userId={ctx.user.id}
            branchName={co.branches.find((b) => b.id === branchId)?.name ?? "-"} fyCode={currentFy?.code ?? "-"}
            fyStart={currentFy?.startDate ?? ""} fyEnd={currentFy?.endDate ?? ""} calendar={calendar}
            setStatus={setStatus} dirtyRef={dirtyRef} onOpenSource={openSource}
          />
        ) : screen === "rpt-debit-note" || screen === "rpt-credit-note" ? (
          <FinancialNoteRegisterScreen
            key={`${screen}:${companyId}:${branchId}:${fyId}`} kind={screen === "rpt-credit-note" ? "CREDIT" : "DEBIT"}
            companyId={companyId} branchId={branchId} branchName={co.branches.find((b) => b.id === branchId)?.name ?? "-"}
            fyCode={currentFy?.code ?? "-"} fyStart={currentFy?.startDate ?? ""} fyEnd={currentFy?.endDate ?? ""}
            calendar={calendar} setStatus={setStatus} dirtyRef={dirtyRef} onOpenSource={openSource}
          />
        ) : screen === "rpt-journal" ? (
          <JournalRegisterScreen
            key={`${screen}:${companyId}:${branchId}:${fyId}`} companyId={companyId} branchId={branchId}
            branchName={co.branches.find((b) => b.id === branchId)?.name ?? "-"} fyCode={currentFy?.code ?? "-"}
            fyStart={currentFy?.startDate ?? ""} fyEnd={currentFy?.endDate ?? ""} calendar={calendar}
            setStatus={setStatus} dirtyRef={dirtyRef} onOpenSource={openSource}
          />
        ) : screen === "rpt-receipt-payment" ? (
          <ReceiptPaymentRegisterScreen
            key={`${screen}:${companyId}:${branchId}:${fyId}`} companyId={companyId} branchId={branchId}
            branchName={co.branches.find((b) => b.id === branchId)?.name ?? "-"} fyCode={currentFy?.code ?? "-"}
            fyStart={currentFy?.startDate ?? ""} fyEnd={currentFy?.endDate ?? ""} calendar={calendar}
            setStatus={setStatus} dirtyRef={dirtyRef} onOpenSource={openSource}
          />
        ) : screen === "rpt-sales" ? (
          <SalesRegisterScreen
            key={`${screen}:${companyId}:${branchId}:${fyId}`} companyId={companyId} branchId={branchId} userId={ctx.user.id}
            branchName={co.branches.find((b) => b.id === branchId)?.name ?? "-"} fyCode={currentFy?.code ?? "-"}
            fyStart={currentFy?.startDate ?? ""} fyEnd={currentFy?.endDate ?? ""} calendar={calendar}
            setStatus={setStatus} dirtyRef={dirtyRef} onOpenSource={openSource}
          />
        ) : screen === "rpt-purchase-return" || screen === "rpt-sales-return" ? (
          <ReturnRegisterScreen
            key={`${screen}:${companyId}:${branchId}:${fyId}`} kind={screen === "rpt-purchase-return" ? "PURCHASE" : "SALES"}
            companyId={companyId} branchId={branchId} userId={ctx.user.id} branchName={co.branches.find((b) => b.id === branchId)?.name ?? "-"}
            fyCode={currentFy?.code ?? "-"} fyStart={currentFy?.startDate ?? ""} fyEnd={currentFy?.endDate ?? ""} calendar={calendar}
            setStatus={setStatus} dirtyRef={dirtyRef} onOpenSource={openSource}
          />
        ) : screen === "rpt-vat" ? (
          <VatRegisterScreen
            key={`${screen}:${companyId}:${branchId}:${fyId}`} companyId={companyId} branchId={branchId} branchName={co.branches.find((b) => b.id === branchId)?.name ?? "-"}
            fyCode={currentFy?.code ?? "-"} fyStart={currentFy?.startDate ?? ""} fyEnd={currentFy?.endDate ?? ""} setStatus={setStatus} dirtyRef={dirtyRef}
          />
        ) : screen === "rpt-day-book" ? (
          <DayBookScreen
            key={`${screen}:${companyId}:${branchId}:${fyId}:${reportIntent?.n ?? 0}`} companyId={companyId} branchId={branchId}
            branchName={co.branches.find((b) => b.id === branchId)?.name ?? "-"} fyCode={currentFy?.code ?? "-"}
            fyStart={currentFy?.startDate ?? ""} fyEnd={currentFy?.endDate ?? ""} calendar={calendar}
            initialRange={reportIntent?.screenId === "rpt-day-book" && reportIntent.preset.kind === "day-book-today" ? todayInFiscalYear(currentFy?.startDate ?? "", currentFy?.endDate ?? "") : undefined}
            setStatus={setStatus} dirtyRef={dirtyRef} onOpenSource={openSource}
          />
        ) : screen === "rpt-cash" ? (
          <CashReportsScreen
            key={`${screen}:${companyId}:${branchId}:${fyId}`} companyName={co.name} companyId={companyId} branchId={branchId}
            branchName={co.branches.find((b) => b.id === branchId)?.name ?? "-"} fyCode={currentFy?.code ?? "-"}
            fyStart={currentFy?.startDate ?? ""} fyEnd={currentFy?.endDate ?? ""} calendar={calendar}
            setStatus={setStatus} dirtyRef={dirtyRef} onOpenSource={openSource}
          />
        ) : screen === "rpt-bank" ? (
          <BankReconciliationScreen
            key={`${screen}:${companyId}:${branchId}:${fyId}`} companyName={co.name} companyId={companyId} branchId={branchId} userId={ctx.user.id}
            branchName={co.branches.find((b) => b.id === branchId)?.name ?? "-"} fyCode={currentFy?.code ?? "-"}
            fyStart={currentFy?.startDate ?? ""} fyEnd={currentFy?.endDate ?? ""} calendar={calendar} setStatus={setStatus} dirtyRef={dirtyRef}
          />
        ) : screen === "rpt-outstanding" ? (
          <OutstandingScreen
            key={`${screen}:${companyId}:${branchId}:${fyId}`} companyId={companyId} branchName={co.branches.find((b) => b.id === branchId)?.name ?? "-"}
            fyCode={co.fiscalYears.find((y) => y.id === fyId)?.code ?? "-"} calendar={calendar} setStatus={setStatus} dirtyRef={dirtyRef}
          />
        ) : screen === "rpt-ageing" ? (
          <AgeingScreen
            key={`${screen}:${companyId}:${branchId}:${fyId}`} companyId={companyId} branchName={co.branches.find((b) => b.id === branchId)?.name ?? "-"}
            fyCode={co.fiscalYears.find((y) => y.id === fyId)?.code ?? "-"} calendar={calendar} setStatus={setStatus} dirtyRef={dirtyRef}
          />
        ) : screen === "fs-ledgers" ? (
          <LedgerReportScreen
            key={`${screen}:${companyId}:${branchId}:${fyId}:${ctx.user.id}:${reportIntent?.n ?? 0}`} companyId={companyId} branchId={branchId} userId={ctx.user.id}
            branchName={co.branches.find((b) => b.id === branchId)?.name ?? "-"} fyCode={currentFy?.code ?? "-"}
            fyStart={co.fiscalYears.find((y) => y.id === fyId)?.startDate ?? ""} fyEnd={co.fiscalYears.find((y) => y.id === fyId)?.endDate ?? ""}
            calendar={calendar} initialLedgerId={reportIntent?.screenId === "fs-ledgers" && reportIntent.preset.kind === "ledger" ? reportIntent.preset.ledgerId : undefined}
            setStatus={setStatus} dirtyRef={dirtyRef} onOpenSource={openSource}
          />
        ) : screen === "fs-statement-templates" ? (
          <StatementTemplatesScreen
            key={`${screen}:${companyId}:${branchId}:${fyId}`} companyId={companyId} branchId={branchId} userId={ctx.user.id} companyName={co.name}
            branchName={co.branches.find((b) => b.id === branchId)?.name ?? "-"} fyCode={currentFy?.code ?? "-"}
            fyStart={currentFy?.startDate ?? ""} fyEnd={currentFy?.endDate ?? ""} setStatus={setStatus} dirtyRef={dirtyRef} calendar={calendar}
            previousFy={previousFy ? { code: previousFy.code, startDate: previousFy.startDate, endDate: previousFy.endDate } : undefined}
          />
        ) : screen === "fs-trial-balance" || screen === "fs-profit-loss" || screen === "fs-balance-sheet" || screen === "nfrs-sme-trial-balance" || screen === "nfrs-sme-profit-loss" || screen === "nfrs-sme-balance-sheet" ? (
          <FinancialStatementScreen companyName={co.name} calendar={calendar}
            key={`${screen}:${companyId}:${branchId}:${fyId}`} kind={screen === "fs-trial-balance" || screen === "nfrs-sme-trial-balance" ? "trial-balance" : screen === "fs-profit-loss" || screen === "nfrs-sme-profit-loss" ? "profit-loss" : "balance-sheet"}
            companyId={companyId} branchId={branchId} userId={ctx.user.id} fyCode={currentFy?.code ?? "-"}
            fyStart={currentFy?.startDate ?? ""} fyEnd={currentFy?.endDate ?? ""}
            previousFy={previousFy ? { code: previousFy.code, startDate: previousFy.startDate, endDate: previousFy.endDate } : undefined}
            setStatus={setStatus} dirtyRef={dirtyRef} reportFamily={screen.startsWith("nfrs-sme-") ? "NFRS for SMEs" : undefined}
          />
        ) : screen === "nfrs-sme-cash-flow" || screen === "fs-cash-flow" ? (
          <CashFlowScreen reportFamily={screen === "fs-cash-flow" ? "Financial Statements" : undefined}
            key={`${screen}:${companyId}:${branchId}:${fyId}`} companyName={co.name} companyId={companyId} branchId={branchId} fyCode={currentFy?.code ?? "-"}
            fyStart={currentFy?.startDate ?? ""} fyEnd={currentFy?.endDate ?? ""} calendar={calendar} setStatus={setStatus} dirtyRef={dirtyRef}
            previousFy={previousFy ? { code: previousFy.code, startDate: previousFy.startDate, endDate: previousFy.endDate } : undefined}
          />
        ) : screen === "nfrs-sme-changes-equity" || screen === "fs-owners-equity" ? (
          <ChangesInEquityScreen reportFamily={screen === "fs-owners-equity" ? "Financial Statements" : undefined}
            key={`${screen}:${companyId}:${branchId}:${fyId}`} companyName={co.name} companyId={companyId} branchId={branchId} fyCode={currentFy?.code ?? "-"}
            fyStart={currentFy?.startDate ?? ""} fyEnd={currentFy?.endDate ?? ""} calendar={calendar} setStatus={setStatus} dirtyRef={dirtyRef}
          />
        ) : screen === "nfrs-sme-reporting" ? (
          <NfrsSmeReportingScreen
            key={`${screen}:${companyId}:${branchId}:${fyId}`} companyId={companyId} branchId={branchId}
            fyCode={co.fiscalYears.find((y) => y.id === fyId)?.code ?? "-"} setStatus={setStatus} dirtyRef={dirtyRef} onNavigate={(target) => void navigate(target)}
          />
        ) : screen === "sales-challans" ? (
          <SalesChallanWorkspace
            key={`${screen}:${companyId}:${branchId}:${fyId}`} companyId={companyId} branchId={branchId} userId={ctx.user.id}
            branchName={co.branches.find((b) => b.id === branchId)?.name ?? "-"} fyCode={co.fiscalYears.find((y) => y.id === fyId)?.code ?? "-"}
            calendar={calendar} setStatus={setStatus} dirtyRef={dirtyRef} externalMessage={note} openRequest={openRequest}
            onCreateInvoice={(id) => { setSalesFromChallan({ id, n: Date.now() }); dirtyRef.current = false; setScreen("sales-invoices"); }}
          />
        ) : screen === "stock-transfer" || screen === "stock-adjustment" || screen === "stock-issue" || screen === "stock-consumption" || screen === "stock-issue-return" || screen === "stock-finished-goods" || screen === "physical-stock" ? (
          <StockEntryWorkspace
            key={`${screen}:${companyId}:${branchId}:${fyId}`} type={screen === "stock-transfer" ? "TRANSFER" : screen === "stock-adjustment" ? "ADJUSTMENT" : screen === "stock-issue" ? "ISSUE" : screen === "stock-issue-return" ? "ISSUE_RETURN" : screen === "stock-finished-goods" ? "FINISHED_GOODS" : screen === "physical-stock" ? "PHYSICAL" : "CONSUMPTION"} companyId={companyId} branchId={branchId} userId={ctx.user.id}
            branchName={co.branches.find((b) => b.id === branchId)?.name ?? "-"} fyCode={co.fiscalYears.find((y) => y.id === fyId)?.code ?? "-"}
            calendar={calendar} setStatus={setStatus} dirtyRef={dirtyRef} externalMessage={note} openRequest={openRequest}
          />
        ) : screen === "sales-invoices" ? (
          <SalesInvoiceWorkspace
            key={`${screen}:${companyId}:${branchId}:${fyId}`} fromChallan={salesFromChallan} companyId={companyId} branchId={branchId} userId={ctx.user.id}
            branchName={co.branches.find((b) => b.id === branchId)?.name ?? "-"} fyCode={co.fiscalYears.find((y) => y.id === fyId)?.code ?? "-"}
            calendar={calendar} setStatus={setStatus} dirtyRef={dirtyRef} externalMessage={note} openRequest={openRequest}
            onReturnGoods={(id) => { setReturnFromInvoice({ id, n: Date.now() }); dirtyRef.current = false; setScreen("sales-returns"); }}
          />
        ) : screen === "cash-bank" ? (
          <CashBankVoucherWorkspace
            key={`${screen}:${companyId}:${branchId}:${fyId}`} companyId={companyId} branchId={branchId} userId={ctx.user.id}
            branchName={co.branches.find((b) => b.id === branchId)?.name ?? "-"} fyCode={co.fiscalYears.find((y) => y.id === fyId)?.code ?? "-"}
            calendar={calendar} setStatus={setStatus} dirtyRef={dirtyRef} externalMessage={note} openRequest={openRequest}
          />
        ) : screen === "stock-opening" ? (
          <StockOpeningScreen
            key={`${screen}:${companyId}:${branchId}:${fyId}`} companyId={companyId} branchId={branchId} fyId={fyId}
            branchName={co.branches.find((b) => b.id === branchId)?.name ?? "-"} fyCode={co.fiscalYears.find((y) => y.id === fyId)?.code ?? "-"}
            calendar={calendar} setStatus={setStatus} dirtyRef={dirtyRef} externalMessage={note}
          />
        ) : screen === "code-numbering" ? (
          <CodeNumberingScreen key={`${screen}:${companyId}`} companyId={companyId} userId={ctx.user.id} setStatus={setStatus} dirtyRef={dirtyRef} externalMessage={note} />
        ) : screen === "company-new" ? (
          <NewCompanyScreen key={screen} userId={ctx.user.id} calendar={calendar} setStatus={setStatus} dirtyRef={dirtyRef} onCreated={onCompanyCreated} />
        ) : screen === "copy-master" ? (
          <CopyMasterScreen key={screen} companies={ctx.companies} companyId={companyId} userId={ctx.user.id} setStatus={setStatus} dirtyRef={dirtyRef} />
        ) : screen === "company-trash" ? (
          <CompanyTrashScreen key={screen} setStatus={setStatus} onRestored={refreshCtx} />
        ) : screen === "number-series" ? (
          <NumberSeriesScreen key={`${screen}:${companyId}`} companyId={companyId} userId={ctx.user.id} company={co} setStatus={setStatus} dirtyRef={dirtyRef} externalMessage={note} />
        ) : screen === "opening-bills" ? (
          <OpeningBillScreen
            key={`${screen}:${companyId}:${branchId}:${fyId}`} companyId={companyId} branchId={branchId} userId={ctx.user.id} calendar={calendar}
            branchName={co.branches.find((b) => b.id === branchId)?.name ?? "-"} fyCode={co.fiscalYears.find((y) => y.id === fyId)?.code ?? "-"}
            setStatus={setStatus} dirtyRef={dirtyRef}
          />
        ) : screen === "opening-balance" ? (
          <OpeningBalanceScreen
            key={`${screen}:${companyId}:${branchId}:${fyId}`} companyId={companyId} branchId={branchId} fyId={fyId} userId={ctx.user.id}
            branchName={co.branches.find((b) => b.id === branchId)?.name ?? "-"} fyCode={co.fiscalYears.find((y) => y.id === fyId)?.code ?? "-"}
            setStatus={setStatus} dirtyRef={dirtyRef} externalMessage={note}
          />
        ) : (
        <MasterScreen key={`${screen}:${companyId}:${masterOpenReq?.n ?? 0}`} def={MASTERS[screen]} companyId={companyId} initialRecordId={masterOpenReq?.screen === screen ? masterOpenReq.recordId : null} setStatus={setStatus} dirtyRef={dirtyRef} externalMessage={note} calendar={calendar} onContextChanged={refreshCtx} userId={ctx.user.id} />
        )}
      </div>
      <LedgerJobWatcher companyId={companyId} userId={ctx.user.id} />
      <StatusBar
        status={status} company={co.name}
        branch={co.branches.find((b) => b.id === branchId)?.name ?? "-"}
        fy={co.fiscalYears.find((y) => y.id === fyId)?.code ?? "-"}
      />
      <GlobalCalculator />
      {paletteOpen && <CommandPalette items={PALETTE_ITEMS} companyId={companyId} onSelect={selectPaletteItem} onClose={() => setPaletteOpen(false)} />}
    </div>
    </QuickCreateHost>
  );
}
