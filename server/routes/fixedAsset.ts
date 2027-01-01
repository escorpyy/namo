import { reportBranches } from "./_branches";
import { Router, type Request } from "express";
import { actorOf, companyOf, idOf, optWhole, pick, q, whole } from "./_input";
import { HttpError, wrap } from "./_util";
import { assetLookups, deleteAsset, disposeAsset, listAssets, postDepreciation, reverseRun, saveAsset, savePoolYear, taxRegister, type AssetInput } from "../services/fixedAsset";

export const fixedAssetRouter = Router();

const between = (v: unknown, name: string, lo: number, hi: number) => {
  const n = whole(v, name);
  if (n < lo || n > hi) throw new HttpError(400, `${name} must be between ${lo} and ${hi}.`, name);
  return n;
};
const fyIn = (v: unknown) => between(v, "fy", 2050, 2100);
const amount = (v: unknown, name: string, fallback = "0") => {
  const s = String(v ?? "").trim() || fallback;
  if (s && !/^\d{1,12}(\.\d{1,2})?$/.test(s)) throw new HttpError(400, `${name}: an amount with two decimals at most.`, name);
  return s;
};
const oneOf = <T extends string>(v: unknown, name: string, list: readonly T[]) => {
  if (!list.includes(v as T)) throw new HttpError(400, `${name} must be one of ${list.join(", ")}.`, name);
  return v as T;
};

async function assetBody(req: Request): Promise<[AssetInput, Awaited<ReturnType<typeof actorOf>>]> {
  const b = pick(req.body, { name: "str", acquiredDate: "date", startDate: "date", cost: "str", salvage: "str", priorAccumulated: "str", ratePercent: "str", remarks: "str", inTaxOpening: "bool", units: "str", split: "bool" }, "Asset");
  const purchaseBillLineId = optWhole(req.body.purchaseBillLineId, "purchaseBillLineId") ?? null;
  const billLinked = purchaseBillLineId !== null;
  const name = String(b.name ?? "").trim(), remarks = String(b.remarks ?? "").trim();
  if ((!name && !billLinked) || name.length > 150) throw new HttpError(400, "Enter a name (150 characters at most).", "name");
  if (remarks.length > 200) throw new HttpError(400, "Remarks: 200 characters at most.", "remarks");
  if (!b.acquiredDate && !billLinked) throw new HttpError(400, "Enter the date acquired.", "acquiredDate");
  const rate = String(b.ratePercent ?? "").trim();
  if (rate && !/^\d{1,3}(\.\d{1,2})?$/.test(rate)) throw new HttpError(400, "Rate: a percentage with two decimals at most.", "ratePercent");
  const life = optWhole(req.body.lifeMonths, "lifeMonths") ?? null;
  if (life && life > 1200) throw new HttpError(400, "Useful life: 100 years at most.", "lifeMonths");
  const units = String(b.units ?? "").trim();
  if (units && !/^\d{1,6}(\.\d{1,6})?$/.test(units)) throw new HttpError(400, "Units must be a number.", "units");
  return [{
    units, split: !!b.split,
    companyId: whole(req.body.companyId, "companyId"), branchId: whole(req.body.branchId, "branchId"), name, remarks,
    pool: oneOf(req.body.pool, "pool", ["A", "B", "C", "D", "E"]), method: oneOf(req.body.method, "method", ["STRAIGHT_LINE", "WRITTEN_DOWN_VALUE"]),
    productId: optWhole(req.body.productId, "productId") ?? null, purchaseBillLineId,
    acquiredDate: b.acquiredDate, startDate: b.startDate ?? "", cost: amount(b.cost, "cost"), salvage: amount(b.salvage, "salvage"),
    priorAccumulated: amount(b.priorAccumulated, "priorAccumulated"), lifeMonths: life, ratePercent: rate || null, inTaxOpening: !!b.inTaxOpening,
    assetGLId: optWhole(req.body.assetGLId, "assetGLId") ?? 0, accumulatedGLId: optWhole(req.body.accumulatedGLId, "accumulatedGLId") ?? 0, expenseGLId: optWhole(req.body.expenseGLId, "expenseGLId") ?? 0,
  }, await actorOf(req)];
}

fixedAssetRouter.get("/", wrap(async (req, res) => {
  res.json(await listAssets(companyOf(req), reportBranches(req), fyIn(q(req, "fy")), between(q(req, "month"), "month", 1, 12)));
}));
fixedAssetRouter.get("/lookups", wrap(async (req, res) => { res.json(await assetLookups(companyOf(req))); }));
fixedAssetRouter.get("/tax", wrap(async (req, res) => { res.json(await taxRegister(companyOf(req), fyIn(q(req, "fy")))); }));
fixedAssetRouter.put("/tax", wrap(async (req, res) => {
  res.json(await savePoolYear({
    companyId: whole(req.body.companyId, "companyId"), fy: fyIn(req.body.fy), pool: oneOf(req.body.pool, "pool", ["A", "B", "C", "D"]),
    openingBase: amount(req.body.openingBase, "openingBase", ""), repair: amount(req.body.repair, "repair"), emptied: !!req.body.emptied, extraRate: !!req.body.extraRate,
  }, await actorOf(req)));
}));
fixedAssetRouter.post("/runs", wrap(async (req, res) => {
  res.status(201).json(await postDepreciation({
    companyId: whole(req.body.companyId, "companyId"), branchId: whole(req.body.branchId, "branchId"), fy: fyIn(req.body.fy),
    month: between(req.body.month, "month", 1, 12), date: String(req.body.date ?? ""),
  }, await actorOf(req)));
}));
fixedAssetRouter.post("/runs/:id/reverse", wrap(async (req, res) => {
  res.json(await reverseRun(idOf(req), whole(req.body.companyId, "companyId"), await actorOf(req)));
}));
fixedAssetRouter.post("/", wrap(async (req, res) => {
  const [input, actor] = await assetBody(req);
  res.status(201).json(await saveAsset(null, input, actor));
}));
fixedAssetRouter.put("/:id", wrap(async (req, res) => {
  const [input, actor] = await assetBody(req);
  res.json(await saveAsset(idOf(req), input, actor));
}));
fixedAssetRouter.post("/:id/dispose", wrap(async (req, res) => {
  res.json(await disposeAsset(idOf(req), whole(req.body.companyId, "companyId"), String(req.body.date ?? ""), amount(req.body.proceeds, "proceeds"), await actorOf(req)));
}));
fixedAssetRouter.delete("/:id", wrap(async (req, res) => {
  res.json(await deleteAsset(idOf(req), companyOf(req), await actorOf(req)));
}));
