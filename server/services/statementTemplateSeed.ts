import { and, eq, sql } from "drizzle-orm";
import * as S from "../db/schema";
import { buildNfrsSmeDefinition, NFRS_SME_TEMPLATE_DESCRIPTION, NFRS_SME_TEMPLATE_NAME, type SeedSelector, type SeedTarget } from "../db/seeds/fs.seed";
import { codeIn, type ChartScope } from "./companyDefaults";
import type { Tx } from "./purchase/common";
import { writeDefinition } from "./statementTemplates";

// Resolves fs.seed's catalogue codes to this company's group/subgroup IDs. A catalogue entry the company does not have
// (a new company starts with a small chart) resolves to null and is left out of the template.
export async function resolverFor(tx: Tx, companyId: number, scope: ChartScope) {
  const groups = await tx.select({ id: S.accountGroup.id, code: S.accountGroup.code }).from(S.accountGroup).where(eq(S.accountGroup.companyId, companyId));
  const subs = await tx.select({ id: S.accountSubGroup.id, code: S.accountSubGroup.code, groupId: S.accountSubGroup.accountGroupId })
    .from(S.accountSubGroup).innerJoin(S.accountGroup, eq(S.accountSubGroup.accountGroupId, S.accountGroup.id)).where(eq(S.accountGroup.companyId, companyId));
  const groupByCode = new Map(groups.map((g) => [g.code, g.id]));
  const subByKey = new Map(subs.map((x) => [`${x.groupId}/${x.code}`, x.id]));
  const local = (key: string) => { try { return codeIn(scope, key); } catch { return null; } }; // no code in this scope = not in this chart
  return (selector: SeedSelector): SeedTarget | null => {
    if ("role" in selector) return { glSetupRole: selector.role };
    if ("flag" in selector) return { accountFlag: selector.flag };
    if ("group" in selector) {
      const code = local(selector.group), id = code ? groupByCode.get(code) : undefined;
      return id ? { accountGroupId: id } : null;
    }
    const [groupKey] = selector.sub.split("/");
    const groupCode = local(groupKey), subCode = local(selector.sub);
    const groupId = groupCode ? groupByCode.get(groupCode) : undefined;
    const id = groupId && subCode ? subByKey.get(`${groupId}/${subCode}`) : undefined;
    return id ? { accountSubGroupId: id } : null;
  };
}

/**
 * Create (or re-sync) the company's read-only system template "NFRS for SMEs". Idempotent: the system template is owned by this
 * seed and nobody can edit it, so re-running simply rewrites it from fs.seed. It becomes the default only when the company has none.
 * Reports never write ledger entries; this writes only StatementTemplate / Line / Formula / Mapping rows.
 */
export async function seedNfrsStatementTemplate(tx: Tx, companyId: number, scope: ChartScope = "FULL") {
  const [existing] = await tx.select().from(S.statementTemplate)
    .where(and(eq(S.statementTemplate.companyId, companyId), eq(S.statementTemplate.isSystem, true), eq(S.statementTemplate.isActive, true))).limit(1);
  let template = existing;
  if (!template) {
    const [anyDefault] = await tx.select({ id: S.statementTemplate.id }).from(S.statementTemplate)
      .where(and(eq(S.statementTemplate.companyId, companyId), eq(S.statementTemplate.isDefault, true), eq(S.statementTemplate.isActive, true))).limit(1);
    const [taken] = await tx.select({ id: S.statementTemplate.id }).from(S.statementTemplate)
      .where(and(eq(S.statementTemplate.companyId, companyId), sql`lower(${S.statementTemplate.name}) = lower(${NFRS_SME_TEMPLATE_NAME})`)).limit(1);
    // A user template already called "NFRS for SMEs" keeps its name; the system one is suffixed rather than refused.
    [template] = await tx.insert(S.statementTemplate).values({
      companyId, name: taken ? `${NFRS_SME_TEMPLATE_NAME} (system)` : NFRS_SME_TEMPLATE_NAME, description: NFRS_SME_TEMPLATE_DESCRIPTION,
      isSystem: true, isDefault: !anyDefault,
    }).returning();
  }
  const definition = buildNfrsSmeDefinition(await resolverFor(tx, companyId, scope));
  await writeDefinition(tx, companyId, template.id, definition);
  return template;
}
