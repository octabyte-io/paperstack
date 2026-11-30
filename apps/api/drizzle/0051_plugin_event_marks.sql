ALTER TABLE "event_done_marks" ADD COLUMN "gave_up" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "plugins_may_see" boolean DEFAULT true NOT NULL;