import { describe, expect, it } from "vitest";
import { REASONS, TYPE_TEXT, reasonLabel, stockEntryConfig, type StockForm } from "../src/screens/inventory/StockEntryScreen";
import { blankLine } from "../src/lib/purchaseForm";
import type { PDoc, PLookups } from "../src/api";

// Stock Transfer and Stock Adjustment share one screen; the form rules live in stockEntryConfig. These tests run them without a browser:
// what a new form starts with, what is refused, and the payload that goes to the server.

const lookups = {
  vendors: [], subLedgers: [], agents: [],
  locations: [{ id: 1, code: "STORE", name: "Main store", isActive: true }, { id: 2, code: "SHOP", name: "Shop floor", isActive: true }],
  units: [{ id: 1, code: "KG", name: "Kilogram", decimalPlaces: 2 }],
  products: [
    { id: 10, code: "RICE", description: "Rice", type: "STOCK", isActive: true, baseUnitId: 1, tracksBatch: false, tracksExpiry: false, defaultLocationId: null, purchaseRate: null, alternateUnits: [] },
    { id: 11, code: "MED", description: "Medicine", type: "STOCK", isActive: true, baseUnitId: 1, tracksBatch: true, tracksExpiry: true, defaultLocationId: null, purchaseRate: null, alternateUnits: [] },
    { id: 12, code: "CONS", description: "Consulting", type: "SERVICE", isActive: true, baseUnitId: 1, tracksBatch: false, tracksExpiry: false, defaultLocationId: null, purchaseRate: null, alternateUnits: [] },
  ],
  terms: [],
  fiscalYears: [{ id: 1, code: "2082/83", startDate: "2025-07-17", endDate: "2026-07-16", isActive: true, isClosed: false, isCurrent: true }],
} as unknown as PLookups;
const api = {} as any;
const cfgOf = (type: "TRANSFER" | "ADJUSTMENT") => stockEntryConfig(type, "2082/83", api, () => lookups);
const line = (over: Record<string, string>) => ({ ...blankLine(), ...over });
const cfgAny = (type: "ISSUE" | "CONSUMPTION" | "ISSUE_RETURN" | "FINISHED_GOODS") => stockEntryConfig(type, "2082/83", api, () => lookups);
const filled = (over: Partial<StockForm>): StockForm => ({ ...cfgOf("TRANSFER").emptyForm(lookups), entryDate: "2026-01-10", ...over });

describe("stock entry screens", () => {
  it("new forms start sensibly for each type", () => {
    const t = cfgOf("TRANSFER").emptyForm(lookups), a = cfgOf("ADJUSTMENT").emptyForm(lookups);
    expect(t.direction).toBe(""); expect(t.reason).toBe("");
    expect(a.direction).toBe("DECREASE"); expect(a.reason).toBe("PHYSICAL_COUNT");
    expect(cfgOf("TRANSFER").title).toBe("Stock Transfer"); expect(cfgOf("ADJUSTMENT").title).toBe("Stock Adjustment");
    expect(TYPE_TEXT.TRANSFER.docType).toBe("STOCK_TRANSFER"); expect(TYPE_TEXT.ADJUSTMENT.docType).toBe("STOCK_ADJUSTMENT");
  });

  it("a transfer needs a destination that differs from the source", () => {
    const cfg = cfgOf("TRANSFER"), lines = [line({ productId: "10", qty: "5" })];
    expect(cfg.validate(filled({ lines }), lookups).toLocationId).toMatch(/where the goods go/);
    expect(cfg.validate(filled({ locationId: "1", toLocationId: "1", lines }), lookups).toLocationId).toMatch(/different/);
    const ok = cfg.validate(filled({ locationId: "1", toLocationId: "2", lines }), lookups);
    expect(Object.values(ok).filter(Boolean)).toEqual([]);
    // stock with no location can be moved into a location
    expect(Object.values(cfg.validate(filled({ locationId: "", toLocationId: "2", lines }), lookups)).filter(Boolean)).toEqual([]);
  });

  it("an adjustment needs a direction and a reason", () => {
    const cfg = cfgOf("ADJUSTMENT"), lines = [line({ productId: "10", qty: "1" })];
    const e = cfg.validate({ ...cfg.emptyForm(lookups), entryDate: "2026-01-10", direction: "", reason: "", lines }, lookups);
    expect(e.direction).toBeTruthy(); expect(e.reason).toBeTruthy();
    expect(Object.values(cfg.validate({ ...cfg.emptyForm(lookups), entryDate: "2026-01-10", lines }, lookups)).filter(Boolean)).toEqual([]);
  });

  it("needs lines, a date, stock items only, and batch / expiry for tracked products", () => {
    const cfg = cfgOf("TRANSFER"), head = { locationId: "1", toLocationId: "2" };
    expect(cfg.validate(filled({ ...head }), lookups).lines).toMatch(/at least one line/i);
    expect(cfg.validate(filled({ ...head, entryDate: "", lines: [line({ productId: "10", qty: "1" })] }), lookups).entryDate).toBeTruthy();
    expect(cfg.validate(filled({ ...head, lines: [line({ productId: "12", qty: "1" })] }), lookups).lines).toMatch(/stock items/);
    const tracked = cfg.validate(filled({ ...head, lines: [line({ productId: "11", qty: "1" })] }), lookups);
    expect(Object.keys(tracked).some((k) => /^L\./.test(k))).toBe(true);
  });

  it("sends only what the server takes: quantity, unit and tracking, no rate or line location", () => {
    const body = cfgOf("TRANSFER").toPayload(filled({ locationId: "1", toLocationId: "2", remarks: " moved ", lines: [line({ productId: "10", qty: "5", rate: "99", locationId: "2" })] }), undefined) as any;
    expect(body).toMatchObject({ entryDate: "2026-01-10", fiscalYear: "2082/83", locationId: 1, toLocationId: 2, remarks: "moved", entryNumber: null, numberSeriesId: null });
    expect(body.direction).toBeUndefined(); expect(body.reason).toBeUndefined();
    expect(body.lines).toHaveLength(1);
    expect(Object.keys(body.lines[0]).sort()).toEqual(["altQty", "altUnitId", "batchNo", "expiryDate", "productId", "qty", "unitId"]);
    expect(body.lines[0]).toMatchObject({ productId: 10, qty: "5" });
  });

  it("an adjustment payload carries direction and reason and no destination; no source location is sent as null", () => {
    const cfg = cfgOf("ADJUSTMENT");
    const body = cfg.toPayload({ ...cfg.emptyForm(lookups), entryDate: "2026-01-10", direction: "INCREASE", reason: "FOUND", lines: [line({ productId: "10", qty: "2" })] }, undefined) as any;
    expect(body).toMatchObject({ locationId: null, direction: "INCREASE", reason: "FOUND" });
    expect("toLocationId" in body).toBe(false);
  });

  it("a saved entry keeps its number and is only editable while a draft", () => {
    const cfg = cfgOf("TRANSFER");
    const doc = { id: 3, entryNumber: "ST-0003", numberSeriesId: 4, entryDate: "2026-01-10", locationId: 1, toLocationId: 2, direction: null, reason: null, remarks: null, isConfirmed: false, lines: [{ productId: 10, qty: "5.00", unitId: 1, altQty: null, altUnitId: null, batchNo: null, expiryDate: null }] } as unknown as PDoc;
    const form = cfg.toForm(doc, lookups);
    expect(form).toMatchObject({ docNumber: "ST-0003", locationId: "1", toLocationId: "2" });
    expect((cfg.toPayload(form, doc) as any)).toMatchObject({ entryNumber: "ST-0003", numberSeriesId: 4 });
    expect(cfg.editable(doc)).toBe(true); expect(cfg.deletable(doc)).toBe(true);
    expect(cfg.editable({ ...doc, isConfirmed: true } as PDoc)).toBe(false); expect(cfg.deletable({ ...doc, isConfirmed: true } as PDoc)).toBe(false);
  });

  it("names every reason the server accepts", () => {
    expect(REASONS.map(([k]) => k).sort()).toEqual(["DAMAGED", "EXPIRED", "FOUND", "LOST_OR_STOLEN", "OTHER", "PHYSICAL_COUNT", "WASTAGE"]);
    expect(reasonLabel("LOST_OR_STOLEN")).toBe("Lost or stolen"); expect(reasonLabel(null)).toBe("");
  });

  it("an issue asks who it is for; a consumption does not; neither sends a destination, direction or reason", () => {
    const lines = [line({ productId: "10", qty: "3" })];
    const issue = cfgAny("ISSUE"), use = cfgAny("CONSUMPTION");
    expect(issue.emptyForm(lookups)).toMatchObject({ direction: "", reason: "", issuedTo: "" });
    expect(issue.validate({ ...issue.emptyForm(lookups), entryDate: "2026-01-10", lines }, lookups).issuedTo).toMatch(/who the goods are issued to/);
    expect(Object.values(issue.validate({ ...issue.emptyForm(lookups), entryDate: "2026-01-10", issuedTo: "Kitchen", lines }, lookups)).filter(Boolean)).toEqual([]);
    expect(Object.values(use.validate({ ...use.emptyForm(lookups), entryDate: "2026-01-10", lines }, lookups)).filter(Boolean)).toEqual([]);
    const body = issue.toPayload({ ...issue.emptyForm(lookups), entryDate: "2026-01-10", locationId: "1", issuedTo: " Kitchen ", lines }, undefined) as any;
    expect(body).toMatchObject({ locationId: 1, issuedTo: "Kitchen" });
    for (const k of ["toLocationId", "direction", "reason"]) expect(k in body).toBe(false);
    expect(TYPE_TEXT.ISSUE.docType).toBe("STOCK_ISSUE"); expect(TYPE_TEXT.CONSUMPTION.docType).toBe("STOCK_CONSUMPTION");
    expect(issue.toForm({ id: 1, entryNumber: "SI-1", entryDate: "2026-01-10", locationId: 1, issuedTo: "Kitchen", lines: [] } as unknown as PDoc, lookups).issuedTo).toBe("Kitchen");
  });

  it("an issue return must name its issue, defaults come from it, and the payload carries the issue and no cost", () => {
    const cfg = cfgAny("ISSUE_RETURN"), lines = [line({ productId: "10", qty: "3", rate: "99" })];
    expect(cfg.emptyForm(lookups)).toMatchObject({ issueEntryId: "", direction: "", reason: "" });
    expect(cfg.validate({ ...cfg.emptyForm(lookups), entryDate: "2026-01-10", lines }, lookups).issueEntryId).toMatch(/Choose the issue/);
    const form = { ...cfg.emptyForm(lookups), entryDate: "2026-01-10", issueEntryId: "7", locationId: "1", issuedTo: " Kitchen ", lines };
    expect(Object.values(cfg.validate(form, lookups)).filter(Boolean)).toEqual([]);
    const body = cfg.toPayload(form, undefined) as any;
    expect(body).toMatchObject({ issueEntryId: 7, locationId: 1, issuedTo: "Kitchen" });
    expect(body.lines[0].rate).toBeUndefined();
    expect(TYPE_TEXT.ISSUE_RETURN.docType).toBe("STOCK_ISSUE_RETURN");
    expect(cfg.toForm({ id: 2, entryNumber: "SR-1", entryDate: "2026-01-10", locationId: 1, issueEntryId: 7, lines: [] } as unknown as PDoc, lookups).issueEntryId).toBe("7");
  });

  it("a finished goods receipt needs its issue; the factory costs are sent, no rate, direction or reason", () => {
    const cfg = cfgAny("FINISHED_GOODS");
    const head = { ...cfg.emptyForm(lookups), entryDate: "2026-01-10", locationId: "2", lines: [line({ productId: "10", qty: "5" })] };
    expect(cfg.validate(head, lookups).issueEntryId).toMatch(/Choose the issue/);
    const ok = { ...head, issueEntryId: "7", costs: [{ generalLedgerId: "4", amount: "150.50", remarks: " labour ", purchaseBillId: "", billLabel: "" }, { generalLedgerId: "4", amount: "300", remarks: "", purchaseBillId: "9", billLabel: "Bill SB1" }, { generalLedgerId: "", amount: "", remarks: "", purchaseBillId: "", billLabel: "" }] };
    expect(Object.values(cfg.validate(ok, lookups)).filter(Boolean)).toEqual([]);
    const body = cfg.toPayload(ok, undefined) as any;
    expect(body).toMatchObject({ locationId: 2, issueEntryId: 7, costs: [{ generalLedgerId: 4, amount: 150.5, remarks: "labour", purchaseBillId: null }, { generalLedgerId: 4, purchaseBillId: 9 }] });
    expect(body.costs).toHaveLength(2); // the empty row is dropped
    expect(body.lines[0].rate).toBeUndefined();
    for (const k of ["direction", "reason", "toLocationId"]) expect(k in body).toBe(false);
    expect(TYPE_TEXT.FINISHED_GOODS.docType).toBe("STOCK_FINISHED_GOODS");
  });

  it("a half-filled factory cost is an error; a saved receipt shows its costs again", () => {
    const cfg = cfgAny("FINISHED_GOODS");
    const base = { ...cfg.emptyForm(lookups), entryDate: "2026-01-10", issueEntryId: "7", lines: [line({ productId: "10", qty: "5" })] };
    expect(cfg.validate({ ...base, costs: [{ generalLedgerId: "4", amount: "", remarks: "", purchaseBillId: "", billLabel: "" }] }, lookups).costs).toMatch(/Factory cost 1: enter an amount/);
    expect(cfg.validate({ ...base, costs: [{ generalLedgerId: "", amount: "10", remarks: "", purchaseBillId: "", billLabel: "" }] }, lookups).costs).toMatch(/Factory cost 1: choose the ledger/);
    expect(cfg.validate({ ...base, costs: [{ generalLedgerId: "4", amount: "0", remarks: "", purchaseBillId: "", billLabel: "" }] }, lookups).costs).toMatch(/more than zero/);
    const form = cfg.toForm({ id: 3, entryNumber: "FG-1", entryDate: "2026-01-10", issueEntryId: 7, lines: [], costs: [{ generalLedgerId: 4, amount: "150.50", remarks: null }] } as unknown as PDoc, lookups);
    expect(form.costs).toEqual([{ generalLedgerId: "4", amount: "150.5", remarks: "", purchaseBillId: "", billLabel: "" }]);
  });

  it("a physical count accepts zero, asks for every counted quantity and sends no direction or reason", () => {
    const cfg = stockEntryConfig("PHYSICAL", "2082/83", api, () => lookups);
    const head = { ...cfg.emptyForm(lookups), entryDate: "2026-01-10", locationId: "1" };
    expect(Object.values(cfg.validate({ ...head, lines: [line({ productId: "10", qty: "0" })] }, lookups)).filter(Boolean)).toEqual([]);
    expect(cfg.validate({ ...head, lines: [line({ productId: "10", qty: "" })] }, lookups)["L.0.q"]).toMatch(/counted quantity/);
    const body = cfg.toPayload({ ...head, lines: [line({ productId: "10", qty: "0" })] }, undefined) as any;
    expect(body).toMatchObject({ locationId: 1 });
    expect(body.lines[0].qty).toBe("0");
    for (const k of ["direction", "reason", "toLocationId", "issuedTo"]) expect(k in body).toBe(false);
    expect(TYPE_TEXT.PHYSICAL.docType).toBe("STOCK_PHYSICAL");
  });
});
