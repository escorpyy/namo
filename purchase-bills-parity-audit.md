# Purchase Bills parity audit

**Bottom line:** Purchase Bills have strong core accounting and purchasing logic, and share the line-editing grid used by Orders and Challans. The largest visible gap is that the bill workspace loads records but does not render a usable bill list, search, or status filters. Other high-priority concerns are linked-document quantity enforcement, a concurrency gap around additional bills, fragmented landed-cost visibility, and thinner UI interaction coverage than the backend test coverage implies.

This review compares the Purchase Bill workspace and entry screen with Purchase Orders, Purchase Challans, and Import Cost Assessments. It is based on source and test inspection. No files were changed and no tests were run. Statements marked “potential” need database-level or runtime confirmation.

## Comparison at a glance

| Area | Purchase Bills | Orders and Challans | Import Cost Assessments | Assessment |
|---|---|---|---|---|
| Document discovery | Workspace fetches up to 1,000 rows and tracks search/status state, but the list view renders no selectable rows or search/filter UI. It auto-opens the newest record. | Use shared workspace and entry components, but their generic list path also appears to show an empty-list panel rather than a record grid. | Has a purpose-built list/filter and tab workflow. | Bill discovery is a confirmed functional UI gap. Verify whether the generic workspace issue also affects Orders/Challans before treating it as Bill-only. |
| Entry layout | Custom screen composition with bill-specific header, lines, rail, totals, and footer. | Use `EntryShell`/`EntryFrame` for common frame, header, rail, and actions. | Dedicated assessment shell and task-oriented tabs. | Similar overall pattern, but Bill duplicates shared shell behavior and can drift. |
| Line editing | Uses shared `LinesGrid`; F6 adds rows. Linked-source column can be hidden. | Also use `LinesGrid`, with document-specific columns and lifecycle behavior. | Product allocation table uses assessment-specific controls. | Strong parity for grid mechanics; bill-only discoverability and keyboard focus gaps remain. |
| Lifecycle and accounting | Draft/edit, post, journal, stock receipt, return, reversal, quantity reservation, vendor-reference checks, and import/service-cost linkage. | Order approval/close/cancel; Challan receipt confirmation and stock movement. | Apply/reverse assessments and revalue stock. | Backend feature coverage is substantial across sections. |
| Cost visibility | “Net costing” shows the bill’s own line/header terms and excludes VAT and landed costs. | Orders and Challans are not landed-cost summaries. | Shows allocated service costs, assessment charges, and landed values by product. | Costing is distributed across separate screens; no single bill-side product-level reconciliation of all costs. |
| UI regression tests | No Bill/Order/Challan screen-level render or interaction tests found in inspected tests. | Same gap. | Has assessment entry/tab render tests, but not keyboard interaction coverage. | Presentation and keyboard behavior are less protected than domain/service behavior. |

## Purchase Bill UI and layout

### Record discovery is the highest-impact issue

`PurchaseBillWorkspace` fetches and maintains bill rows, total, search text, and status filter. Its list-active render shows a title, New action, and empty-list panel rather than the rows or controls. It auto-opens the first loaded record. Once the user closes the open tab, there is no visible direct search, filter, or record-selection route back into an arbitrary bill. See `src/screens/purchase/PurchaseBillWorkspace.tsx` around lines 56–70, 110–116, and 228–255.

This is more than a layout inconsistency: it makes selecting a bill depend on automatic opening and sequential navigation. Implement a visible list with invoice number, vendor, date, status, total, and open action. Reuse existing state where possible. Keep the existing dirty-tab guard when opening another document. Add tests for loading, empty, failed, populated, and filtered states.

The same source review found that the generic `DocWorkspace` list view also renders an empty-list panel while its config includes search and columns. Orders and Challans use this shared workspace path. That suggests the discovery issue may be shared across purchasing documents, not unique to bills. Confirm the actual rendered product behavior before implementing only a Bill-specific list. See `src/components/purchase/DocWorkspace.tsx` around lines 43–60 and 212–279.

### Entry composition is related but not consistent

Bills have a bespoke screen layout in `PurchaseBillScreen.tsx`; Orders and Challans assemble the common `EntryFrame` and `EntryButtons` from `EntryShell.tsx`. The bill screen locally implements related concerns such as header folding, rail state, shortcut handling, ledger peek, tabs, and footer actions. Bill-specific behavior is valid—import details, bill terms, net-costing, and posting/reversal actions need dedicated slots—but duplicating the frame behavior increases the chance that accessibility, focus, and responsive fixes reach one screen but not the others.

Migrate shared behavior incrementally rather than forcing all bill-specific controls into the generic shell. Extract or reuse the frame, rail state, shortcut dispatch, and focus-return behavior while leaving bill-specific import and costing controls in explicit extension points.

### Line editing is the strongest UI parity area

Bills, Orders, and Challans use the same `LinesGrid` and underlying row/cell navigation. The grid supports keyboard navigation, removal, fill-down, and read-only disabling. Each document adds its own fields and constraints, which is appropriate. Bill lines also support terms, batch/location details, amount variance feedback, and linked-source information.

There is no visible Add line control in the Bill grid composition identified in the audit; row creation is wired to F6 and grid interactions. Keep F6, but add a visible, keyboard-accessible button. The “Linked to” column toggle in `LinesGrid.tsx` is assigned `tabIndex=-1`, so keyboard-only users cannot reach it through normal tab navigation. Make it focusable and provide a clear accessible name and expanded/collapsed state.

### Recent bills look actionable but are not

The Recent bills panel in `BillTables.tsx` renders invoice references as static cells. It does not expose a button, link, focus target, or open callback. Either make invoice references open the corresponding bill in a workspace tab, preserving unsaved-change guards, or style and label the panel clearly as informational.

### Width and scrolling need a responsive pass

The bill header table has a large minimum width, the import dialog has a wide table, and the line grid remains horizontally scrollable. The entry screen also has independent scroll areas for the header, lines, and context rail. The initial rail-collapse decision samples the viewport once and does not respond to later resizing. These are confirmed source constraints, but the audit did not exercise actual viewport sizes.

Test the full composition at compact widths and after resizing. Prefer CSS-driven reflow or a resize-aware layout. On narrow screens, consider stacking the rail or presenting it as an overlay and keeping the footer and primary line actions visible.

### Dialog dismissal can lose changes

Import details are kept in a local draft until Save. The changed-data backdrop path is guarded, but Cancel and Escape close the dialog without a discard confirmation. Make all dismissal paths consistent: either ask before discarding modified values or make the cancellation semantics explicit. Restore focus to the invoking control after closing.

## Feature and lifecycle comparison

### Core bill features are present

The Bill service implements draft creation/editing, vendor and subledger checks, fiscal-period controls, due-date rules, number series, purchase-type/product compatibility, term validation, posting, journal creation, stock receipt, reversals, and return-related guards. Vendor invoice references are checked case-insensitively for a vendor and optional subledger, with reversed references reusable. Orders and Challans have their own approval, cancellation, confirmation, and receipt checks.

The feature difference between sections is generally appropriate: a purchase order is a commitment, a challan records receipt, and a bill posts financial and inventory effects. The cross-section concern is whether quantities and links stay consistent when a bill says it belongs to a specific order or challan.

### Linked-document quantity enforcement needs verification

Bill quantity checking uses line-level `challanLineId` and `purchaseOrderLineId` values. The service also validates header-level linked documents. The inspected service does not clearly require every bill line to reference a corresponding source line when the header names an order or challan. An unlinked line could therefore fall outside the linked-document quantity ceiling in service logic.

Treat this as a potentially consequential gap, not a confirmed production defect: database constraints or triggers may restrict combinations that are not apparent in the service. Inspect those rules and add tests for a linked header with unlinked lines, mixed linked/unlinked lines, mismatched products, wrong-branch references, partial billing, and over-billing. Then define the intended behavior: require every consuming line to link to its source, or explicitly distinguish direct-bill lines so they cannot be mistaken for billed order/challan quantities.

### Additional-bill creation and reversal may race

When creating an additional bill, `savePurchaseBill` reads the main bill and checks its state without an evident row lock. Posting an additional bill does lock and revalidate the main bill. Reversal checks live posted dependent additional bills, while the inspected dependency check does not include drafts. A concurrent reversal and draft creation could leave a draft linked to a reversed main bill.

Lock the main bill and revalidate it during additional-bill draft creation. Add a transactional race test against main-bill reversal. Separately decide whether additional bills remain a supported user workflow: schema and service logic support them, but the reviewed Bill entry form does not expose a `mainBillId` creation control. Either provide a deliberate UI and history path or formally sunset that legacy model.

### Costing is split across screens

The new Bill “Net costing” view calculates basic amount plus line and header terms, and explicitly excludes VAT and costs outside the bill. Linked service invoices, additional bills, and import assessments affect landed valuation through separate mechanisms. The Import Cost Assessment workflow can display allocated costs and landed values by product, but the Bill screen does not provide a direct assessment navigation or a reconciliation panel.

Keep the two concepts distinct. Rename the current view to “Bill net cost (before landed costs)” or make its scope more prominent. Add a goods-bill cost summary that shows linked service invoices, assessments, any additional-bill history, allocated values, and current assessment state. If adding a landed unit-cost view, use the existing authoritative assessment calculation rather than duplicating costing logic.

Assessment detects some overlapping capitalization cases and provides warnings, but those warnings are advisory. Improve the user-facing confirmation by identifying the affected bill term and amount. Decide whether exact duplicate capitalization should be blocked or require an explicit acknowledgment.

## Shared layout, accessibility, and shortcuts

- `Rails.tsx` sets the rail expand/collapse controls to `tabIndex=-1`. This affects Bills, Orders, and Challans because they use the shared rail. Make the controls keyboard reachable.
- `WorkspaceTabs.tsx` uses tab roles but lacks tab-to-panel relationships and arrow-key tab navigation. Add stable `aria-controls`/`aria-labelledby` links and a roving tab index, with separate accessible close controls.
- Some shared document shortcuts are wired through legacy `useDocScreen` list state, while the workspace UI does not render that list state. Reconcile shortcut help, actual event handling, and the active workspace. Remove or reroute shortcuts that target absent controls.
- Bill-specific shortcuts include F6 for adding a row and Alt+Shift+N for net costing. Keep them in help, but verify focus behavior and ensure they do not fire when a dialog or text input should own the keystroke.
- Shared rail resize has keyboard support, but collapse/expand itself is not reachable in the normal tab order. Test the complete path rather than only the separator.

## Test coverage and confidence

The backend and accounting side has substantial coverage across pure calculations, bill preview, services, API routes, database constraints, purchase returns, import costing, and assessment apply/reverse. Existing tests include order-to-challan-to-bill flows, selected concurrent billing behavior, journal balancing, stock effects, linked service costs, and assessment reversal.

The clear parity gap is screen-level behavior. No Bill, Order, or Challan screen render/interaction tests were found in the inspected test inventory. Import Cost Assessments have static entry and tab render tests, but those do not cover keyboard events, focus, responsive behavior, or full API-connected journeys. Add UI tests for document states, available actions, line controls, dirty-tab navigation, dialogs, shortcut focus, and narrow/resized viewport behavior.

Several service/API/database suites are gated by `DB_READY`. A CI job that does not provide the integration database can skip important persistence and accounting checks while pure-function tests still pass. Make the required integration job explicit and visible in CI.

No tests were run as part of this audit. The findings above describe code and test coverage inspected, not a fresh test-run result.

## Recommended implementation order

1. **Fix document discovery.** Render the bill list with search/filter and explicit open actions. First determine whether the generic workspace has the same issue for Orders and Challans.
2. **Close the linked-quantity ambiguity.** Verify database enforcement and define line-link rules. Add service and DB tests before changing behavior.
3. **Fix additional-bill locking.** Lock and revalidate the main bill at draft creation; test race conditions against reversal. Decide whether this document type is still user-supported.
4. **Add cross-document cost visibility.** Link a goods bill to service bills and assessments, show allocated amounts, and clearly distinguish bill net cost from landed cost.
5. **Add UI interaction protection.** Test bill/order/challan screen states, keyboard controls, tabs, dialogs, dirty-state handling, and compact layouts.
6. **Resolve accessibility gaps.** Make rail controls and linked-column toggles keyboard reachable; complete tab ARIA relationships and shortcut behavior.
7. **Improve responsive layout and smaller usability details.** Reflow headers/rails, add visible Add line, make recent bills useful, and prevent silent dialog draft loss.

## Evidence map

Key implementation files inspected:

- Bill entry and workspace: `src/screens/purchase/PurchaseBillScreen.tsx`, `src/screens/purchase/PurchaseBillWorkspace.tsx`
- Shared entry shell and tabs: `src/components/purchase/EntryShell.tsx`, `DocWorkspace.tsx`, `WorkspaceTabs.tsx`, `Rails.tsx`
- Bill header, lines, and net costing: `src/components/purchase/BillTables.tsx`, `LinesGrid.tsx`, `NetCostingDialog.tsx`, `shared/net-costing.ts`
- Order and Challan entry: `src/screens/purchase/PurchaseOrderScreen.tsx`, `PurchaseChallanScreen.tsx`
- Bill business rules and quantities: `server/services/purchase/purchaseBill.ts`, `quantities.ts`, `docTerms.ts`
- Costing assessments: `server/services/purchase/importAssessment.ts`, `importCostBasis.ts`, `src/screens/purchase/ImportCostAssessmentScreen.tsx`
- Tests: `tests/service.purchase.test.ts`, `api.purchase.test.ts`, `db.purchaseBill.test.ts`, `db.purchaseOrderChallan.test.ts`, `purchase.calc.test.ts`, `purchase.preview.test.ts`, `netCosting.test.ts`, `api.costAssessment.test.ts`, `api.importAssessment.test.ts`, `assessment.entry.render.test.ts`, `assessment.tabs.render.test.ts`
