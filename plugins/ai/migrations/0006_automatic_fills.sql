ALTER TABLE "ai_suggestions" ADD COLUMN "previous_value" text;--> statement-breakpoint
ALTER TABLE "ai_suggestions" ADD COLUMN "filled_at" timestamp with time zone;