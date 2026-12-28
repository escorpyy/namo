ALTER TABLE "User" ADD COLUMN "isOwner" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- People who already have a password were set up from the server's command line: they own the installation.
UPDATE "User" SET "isOwner" = true WHERE id IN (SELECT "userId" FROM "AuthAccount" WHERE "providerId" = 'credential');
