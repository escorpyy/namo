import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { fromNodeHeaders } from "better-auth/node";
import { eq } from "drizzle-orm";
import type { NextFunction, Request, Response } from "express";
import { db } from "./db";
import * as S from "./db/schema";

const production = process.env.NODE_ENV === "production";
// No built-in fallback: a secret that is in the source code lets anyone forge a session.
const secret = process.env.BETTER_AUTH_SECRET || (process.env.NODE_ENV === "test" ? "test-only-secret-0123456789abcdef0123456789" : "");
if (secret.length < 32) throw new Error("Set BETTER_AUTH_SECRET in .env to a random string of 32 characters or more.");

export const auth = betterAuth({
  baseURL: process.env.BETTER_AUTH_URL,
  secret,
  // The Vite dev server is a different origin from the API it proxies to.
  trustedOrigins: production ? [] : ["http://localhost:5173", "http://127.0.0.1:5173"],
  database: drizzleAdapter(db, {
    provider: "pg",
    schema: { user: S.user, session: S.authSession, account: S.authAccount, verification: S.authVerification },
  }),
  advanced: { database: { generateId: "serial" } },
  // Accounts are created by an administrator only; there is no public sign-up.
  emailAndPassword: { enabled: true, disableSignUp: true, minPasswordLength: 8 },
  rateLimit: { enabled: process.env.NODE_ENV !== "test", customRules: { "/sign-in/email": { window: 300, max: 5 } } },
  session: { expiresIn: 60 * 60 * 12, updateAge: 60 * 60 },
});

/** Every /api call after this needs a signed-in, active user. That user replaces any `userId` the browser sends. */
export async function requireSession(req: Request, res: Response, next: NextFunction) {
  const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
  const id = Number(session?.user.id);
  const [u] = id ? await db.select({ isActive: S.user.isActive, isOwner: S.user.isOwner }).from(S.user).where(eq(S.user.id, id)) : [];
  if (!u?.isActive) return void res.status(401).json({ message: "Please sign in." });
  res.locals.userId = id;
  res.locals.isOwner = u.isOwner;
  // In the user access master `userId` is the record's own data (whose access it is), so masters are left alone.
  if (!req.path.startsWith("/masters/")) {
    if (req.body && typeof req.body === "object" && !Array.isArray(req.body)) req.body.userId = id;
    if (req.query.userId !== undefined) req.query.userId = String(id);
  }
  next();
}
