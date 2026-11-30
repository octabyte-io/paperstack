CREATE TABLE "settings_problems" (
	"organization_id" uuid PRIMARY KEY DEFAULT nullif(current_setting('paperstack.organization_id', true), '')::uuid NOT NULL,
	"problem" text NOT NULL,
	"model" text NOT NULL,
	"happened_at" timestamp with time zone NOT NULL,
	"fingerprint" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_runs" ADD COLUMN "model" text;