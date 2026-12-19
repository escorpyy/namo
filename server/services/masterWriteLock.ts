import { sql } from "drizzle-orm";
import type { Tx } from "./purchase/common";

// Copy Master and ordinary master writes share this transaction-scoped lock. Company IDs are
// validated as positive 32-bit integers by the API; sorting multiple IDs prevents deadlocks.
const NAMESPACE = 7301;

export async function lockCompanyMasters(tx: Tx, companyId: number): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(${NAMESPACE}, ${companyId})`);
}

export async function lockCompaniesMasters(tx: Tx, companyIds: number[]): Promise<void> {
  for (const id of [...new Set(companyIds)].sort((a, b) => a - b)) await lockCompanyMasters(tx, id);
}
