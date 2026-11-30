ALTER TABLE "ai_runs" ADD COLUMN "newer_words" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_suggestions" ADD COLUMN "version_id" uuid;--> statement-breakpoint
UPDATE "ai_suggestions" SET "version_id" = "ai_runs"."version_id" FROM "ai_runs" WHERE "ai_runs"."organization_id" = "ai_suggestions"."organization_id" AND "ai_runs"."document_id" = "ai_suggestions"."document_id" AND "ai_runs"."version_number" = "ai_suggestions"."version_number";
