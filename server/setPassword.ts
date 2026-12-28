// First administrator, or a forgotten password:  pnpm auth:set-password you@example.com "Your Name"
import "dotenv/config";
import { createInterface } from "node:readline/promises";
import { sql } from "drizzle-orm";
import { auth } from "./auth";
import { db } from "./db";
import * as S from "./db/schema";

const [email, name] = process.argv.slice(2).filter((a) => a !== "--");
if (!email?.includes("@")) {
  console.log("Usage: pnpm auth:set-password <email> [name]\nExisting users:");
  for (const u of await db.select({ email: S.user.email }).from(S.user)) console.log(`  ${u.email}`);
  process.exit(1);
}
let password = process.env.NAMO_PASSWORD;
if (!password) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  password = await rl.question("New password (8 characters or more, shown as you type): ");
  rl.close();
}
if (password.length < 8 || password.length > 128) { console.error("Use 8 to 128 characters."); process.exit(1); }

const ctx = await auth.$context;
let [u] = await db.select({ id: S.user.id }).from(S.user).where(sql`lower(${S.user.email}) = ${email.toLowerCase()}`);
if (!u) [u] = await db.insert(S.user).values({ name: name ?? email.split("@")[0], email: email.toLowerCase() }).returning({ id: S.user.id });
// Better Auth looks users up by the lower-case email.
await db.update(S.user).set({ email: email.toLowerCase() }).where(sql`${S.user.id} = ${u.id}`);
const userId = String(u.id), hash = await ctx.password.hash(password);
const accounts = await ctx.internalAdapter.findAccounts(userId);
if (accounts.some((a) => a.providerId === "credential")) await ctx.internalAdapter.updatePassword(userId, hash);
else await ctx.internalAdapter.linkAccount({ userId, providerId: "credential", accountId: userId, password: hash });
await ctx.internalAdapter.deleteUserSessions(userId);
console.log(`Password set for ${email.toLowerCase()}.`);
process.exit(0);
