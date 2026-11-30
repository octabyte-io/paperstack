ALTER TABLE "exports" ADD COLUMN "told_at" timestamp with time zone;--> statement-breakpoint
-- Exports already over were never emailed, and never will be.
UPDATE "exports" SET "told_at" = "finished_at" WHERE "state" IN ('ready', 'failed');
