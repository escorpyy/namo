import { Router } from "express";
import { sql } from "drizzle-orm";
import { auth } from "../auth";
import { db } from "../db";
import * as S from "../db/schema";
import { setPassword } from "../services/account";
import { HttpError, wrap } from "./_util";

export const accountRouter = Router();

// Owner only: give a user (already in User Master) a password, or reset a forgotten one. Changing your own uses Better Auth.
accountRouter.post("/password", wrap(async (req, res) => {
  if (!res.locals.isOwner) throw new HttpError(403, "Only the owner can set another user's password.");
  const email = String(req.body?.email ?? "").trim().toLowerCase(), password = String(req.body?.password ?? "");
  if (password.length < 8 || password.length > 128) throw new HttpError(400, "Use 8 to 128 characters.", "password");
  const [u] = await db.select({ id: S.user.id }).from(S.user).where(sql`lower(${S.user.email}) = ${email}`);
  if (!u) throw new HttpError(404, "No user with that email. Add them in User Master first.", "email");
  await setPassword(await auth.$context, u.id, email, password);
  res.json({ ok: true });
}));
