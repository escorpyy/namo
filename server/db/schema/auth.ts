import { index, integer, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";
import { user } from "./core";

// Tables Better Auth needs, beside the existing "User". Ids are serial numbers like everywhere else.
// Password hashes live in AuthAccount, which no master screen reads.
const at = () => timestamp({ withTimezone: true });
const stamps = () => ({ createdAt: at().notNull().defaultNow(), updatedAt: at().notNull().defaultNow() });
const owner = () => integer().notNull().references(() => user.id, { onDelete: "cascade" });

export const authSession = pgTable("AuthSession", {
  id: serial().primaryKey(), userId: owner(), token: text().notNull().unique(), expiresAt: at().notNull(),
  ipAddress: text(), userAgent: text(), ...stamps(),
}, (t) => [index("AuthSession_userId_idx").on(t.userId)]);

export const authAccount = pgTable("AuthAccount", {
  id: serial().primaryKey(), userId: owner(), accountId: text().notNull(), providerId: text().notNull(), password: text(),
  accessToken: text(), refreshToken: text(), idToken: text(), accessTokenExpiresAt: at(), refreshTokenExpiresAt: at(), scope: text(), ...stamps(),
}, (t) => [index("AuthAccount_userId_idx").on(t.userId)]);

export const authVerification = pgTable("AuthVerification", {
  id: serial().primaryKey(), identifier: text().notNull(), value: text().notNull(), expiresAt: at().notNull(), ...stamps(),
}, (t) => [index("AuthVerification_identifier_idx").on(t.identifier)]);
