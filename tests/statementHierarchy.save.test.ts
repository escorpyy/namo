import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "../server/db";
import * as S from "../server/db/schema";
import { createStatementTemplate, deleteStatementTemplate, replaceStatementTemplateDefinition, reportFromStatementTemplate } from "../server/services/statementTemplates";
import { autoBuild } from "../src/lib/statementTree";

describe("auto-built statement hierarchy", () => {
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
    const template = await createStatementTemplate(company.id, `hierarchy ${Date.now()}`, null, actor);
    try {
      const saved = await replaceStatementTemplateDefinition(company.id, template.id, def, actor);
      expect(saved.lines).toHaveLength(def.lines.length);
      const day = (d: Date | string) => new Date(d).toISOString().slice(0, 10);
      for (const statement of ["PL", "BS"] as const) {
        const report = await reportFromStatementTemplate({ companyId: company.id, templateId: template.id, statement, branchId: branch.id, fiscalYear: fy.code, from: day(fy.startDate), to: day(fy.endDate) });
        expect(report.rows.length).toBeGreaterThan(0);
        if (statement === "BS") expect(report.checks).toHaveLength(1);
      }
    } finally {
      await deleteStatementTemplate(company.id, template.id, actor);
    }
  });
});
