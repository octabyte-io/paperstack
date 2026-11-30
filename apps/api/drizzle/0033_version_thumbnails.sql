ALTER TABLE "document_versions" ADD COLUMN "thumbnail_key" text;--> statement-breakpoint
ALTER TABLE "document_versions" ADD COLUMN "thumbnail_failed_at" timestamp with time zone;