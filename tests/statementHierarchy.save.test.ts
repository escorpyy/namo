import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { DB_READY } from "./helpers";
import { autoBuild } from "../src/lib/statementTree";

let db: any;
let S: typeof import("../server/db/schema");
let templates: typeof import("../server/services/statementTemplates");

describe.skipIf(!DB_READY)("auto-built statement hierarchy", () => {
  beforeAll(async () => {
    ({ db } = await import("../server/db"));
    S = await import("../server/db/schema");
    templates = await import("../server/services/statementTemplates");
  });

  it("saves and runs for P&L and Balance Sheet", async () => {
    const [company] = await db.select().from(S.company).limit(1);
    const [user] = await db.select().from(S.user).limit(1);
    const [branch] = await db.select().from(S.branch).where(eq(S.branch.companyId, company.id)).limit(1);
    const [fy] = await db.select().from(S.fiscalYear).where(eq(S.fiscalYear.companyId, company.id)).limit(1);
    const groups = await db.select().from(S.accountGroup).where(eq(S.accountGroup.companyId, company.id));
    const subs = await db.select().from(S.accountSubGroup);
    const chart: any = {
      groups: groups.map((g) => ({ id: g.id, code: g.code, name: g.code, type: g.type })),
      subgroups: subs.filter((s) => groups.some((g) => g.id === s.accountGroupId)).map((s) => ({ id: s.id, code: s.code, name: s.code, groupId: s.accountGroupId })),
      ledgers: [],
    };
    let def: any = { lines: [], formulas: [], mappings: [], notes: [] };
    for (const st of ["PL", "BS"] as const) def = autoBuild(def, st, chart, { exactHierarchy: true });
    const actor: any = { userId: user.id };
    const template = await templates.createStatementTemplate(company.id, `hierarchy ${Date.now()}`, null, actor);
    try {
      const saved = await templates.replaceStatementTemplateDefinition(company.id, template.id, def, actor);
      expect(saved.lines).toHaveLength(def.lines.length);
      const day = (d: Date | string) => new Date(d).toISOString().slice(0, 10);
      for (const statement of ["PL", "BS"] as const) {
        const report = await templates.reportFromStatementTemplate({ companyId: company.id, templateId: template.id, statement, branchId: branch.id, fiscalYear: fy.code, from: day(fy.startDate), to: day(fy.endDate) });
        expect(report.rows.length).toBeGreaterThan(0);
        if (statement === "BS") expect(report.checks).toHaveLength(1);
      }
    } finally {
      await templates.deleteStatementTemplate(company.id, template.id, actor);
    }
  });
});
