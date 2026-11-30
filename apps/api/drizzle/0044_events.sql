CREATE TABLE "event_done_marks" (
	"event_id" uuid NOT NULL,
	"handler" text NOT NULL,
	"subject_id" text NOT NULL,
	"state" text DEFAULT 'waiting' NOT NULL,
	"next_try_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"last_error" text,
	"tries" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "event_done_marks_event_id_handler_pk" PRIMARY KEY("event_id","handler"),
	CONSTRAINT "event_done_marks_state_known" CHECK ("event_done_marks"."state" in ('waiting', 'trying_again', 'done', 'failed')),
	CONSTRAINT "event_done_marks_tries" CHECK (jsonb_array_length("event_done_marks"."tries") <= 5)
);
--> statement-breakpoint
CREATE TABLE "events" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"version" integer NOT NULL,
	"happened_at" timestamp with time zone NOT NULL,
	"organization_id" uuid NOT NULL,
	"doer_kind" text NOT NULL,
	"doer_user_id" text,
	"subject_kind" text NOT NULL,
	"subject_id" text NOT NULL,
	"audit_entry_id" uuid,
	"data" jsonb NOT NULL,
	"read_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	CONSTRAINT "events_version" CHECK ("events"."version" >= 1),
	CONSTRAINT "events_doer_kind_known" CHECK ("events"."doer_kind" in ('person', 'system', 'not_signed_in')),
	CONSTRAINT "events_subject_kind_known" CHECK ("events"."subject_kind" in ('document', 'folder', 'tag', 'field', 'option', 'invite', 'person', 'organization'))
);
--> statement-breakpoint
ALTER TABLE "event_done_marks" ADD CONSTRAINT "event_done_marks_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "event_done_marks_open" ON "event_done_marks" USING btree ("subject_id","handler","event_id") WHERE "event_done_marks"."state" in ('waiting', 'trying_again');--> statement-breakpoint
CREATE INDEX "events_unread" ON "events" USING btree ("id") WHERE "events"."read_at" is null;--> statement-breakpoint
CREATE INDEX "events_finished" ON "events" USING btree ("finished_at") WHERE "events"."finished_at" is not null;--> statement-breakpoint
CREATE INDEX "events_audit_entry" ON "events" USING btree ("audit_entry_id");--> statement-breakpoint
-- Written by hand (drizzle-kit can't): a stored event is never rewritten (see the ADR on what an
-- event holds). An UPDATE may change only the delivery bookkeeping, `read_at` and `finished_at`.
CREATE FUNCTION events_unchangeable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(NEW) - 'read_at' - 'finished_at') IS DISTINCT FROM (to_jsonb(OLD) - 'read_at' - 'finished_at') THEN
    RAISE EXCEPTION 'A stored event can''t be rewritten'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER "events_unchangeable" BEFORE UPDATE ON "events" FOR EACH ROW EXECUTE FUNCTION events_unchangeable();