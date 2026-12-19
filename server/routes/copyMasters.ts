import { Router } from "express";
import { COPY_SPECS, isCopyKind, type CopyKind } from "../../shared/copyMasters";
import { previewCopy, runCopy, type CopyInput } from "../services/copyMasters";
import { actorOf, whole } from "./_input";
import { HttpError, wrap } from "./_util";

// Copy Master: copy setup masters from one company into another (shared/copyMasters.ts has the rules; codes are not copied, the target numbers new records).
//   GET  /api/copy-masters/kinds                                  -> the masters that can be copied
//   POST /api/copy-masters/preview  { sourceCompanyId, targetCompanyId, kinds, includeInactive? }          -> what a copy would do; writes nothing
//   POST /api/copy-masters          { sourceCompanyId, targetCompanyId, kinds, includeInactive?, userId?, expectedFingerprint } -> does it, all or nothing
// Records the target already has (same name) are never changed. No login yet (ERP-002): the user comes from the request, like every other route.
export const copyMastersRouter = Router();

function inputOf(body: unknown): CopyInput {
  if (body === null || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "Send a JSON object.");
  const b = body as Record<string, unknown>;
  if (!Array.isArray(b.kinds) || b.kinds.length === 0) throw new HttpError(400, "Choose at least one master to copy.", "kinds");
  const bad = b.kinds.find((k) => !isCopyKind(k));
  if (bad !== undefined) throw new HttpError(400, `'${String(bad).slice(0, 40)}' cannot be copied.`, "kinds");
  if (b.includeInactive !== undefined && typeof b.includeInactive !== "boolean") throw new HttpError(400, "includeInactive must be true or false.", "includeInactive");
  return {
    sourceCompanyId: whole(b.sourceCompanyId, "sourceCompanyId"),
    targetCompanyId: whole(b.targetCompanyId, "targetCompanyId"),
    kinds: [...new Set(b.kinds as CopyKind[])],
    includeInactive: b.includeInactive === true,
  };
}

copyMastersRouter.get("/kinds", (_req, res) => {
  res.json(COPY_SPECS.map((s) => ({
    kind: s.kind, label: s.label, singular: s.singular, group: s.group,
    needs: s.links.filter((l) => l.how === "pull").map((l) => l.label),
    note: s.accept ? `Not copied: ${s.acceptReason}.` : undefined,
  })));
});

copyMastersRouter.post("/preview", wrap(async (req, res) => {
  res.json(await previewCopy(inputOf(req.body)));
}));

copyMastersRouter.post("/", wrap(async (req, res) => {
  const input = inputOf(req.body);
  const fingerprint = req.body && typeof req.body === "object" ? (req.body as Record<string, unknown>).expectedFingerprint : undefined;
  res.status(201).json(await runCopy(input, await actorOf(req), typeof fingerprint === "string" ? fingerprint : ""));
}));
