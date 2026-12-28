import { eq } from "drizzle-orm";
import type { auth } from "../auth";
import { db } from "../db";
import * as S from "../db/schema";

/** Sets or replaces a user's password and ends their sessions. */
export async function setPassword(ctx: Awaited<typeof auth.$context>, id: number, email: string, password: string) {
  await db.update(S.user).set({ email }).where(eq(S.user.id, id)); // Better Auth looks up the lower-case email
  const userId = String(id), hash = await ctx.password.hash(password);
  const accounts = await ctx.internalAdapter.findAccounts(userId);
  if (accounts.some((a) => a.providerId === "credential")) await ctx.internalAdapter.updatePassword(userId, hash);
  else await ctx.internalAdapter.linkAccount({ userId, providerId: "credential", accountId: userId, password: hash });
  await ctx.internalAdapter.deleteUserSessions(userId);
}
