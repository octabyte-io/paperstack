ALTER TABLE "ai_suggestions" ADD COLUMN "tag_id" uuid;--> statement-breakpoint
ALTER TABLE "ai_suggestions" ADD COLUMN "added_tag_id" uuid;--> statement-breakpoint
ALTER TABLE "ai_suggestions" ADD COLUMN "position" integer;