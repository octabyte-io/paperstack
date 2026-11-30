CREATE TABLE "audit_entries" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"happened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"activity" text NOT NULL,
	"doer_kind" text NOT NULL,
	"doer_user_id" text,
	"doer_name" text,
	"doer_email" text,
	"subject_kind" text NOT NULL,
	"subject_id" text NOT NULL,
	"subject_name" text NOT NULL,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"caused_by" uuid,
	"started_count" integer DEFAULT 0 NOT NULL,
	"ip" text,
	"user_agent" text,
	CONSTRAINT "audit_entries_doer_kind_known" CHECK ("audit_entries"."doer_kind" in ('person', 'system', 'not_signed_in')),
	CONSTRAINT "audit_entries_subject_kind_known" CHECK ("audit_entries"."subject_kind" in ('document', 'folder', 'tag', 'field', 'option', 'invite', 'person', 'organization')),
	CONSTRAINT "audit_entries_started_count" CHECK ("audit_entries"."started_count" >= 0)
);
--> statement-breakpoint
ALTER TABLE "audit_entries" ADD CONSTRAINT "audit_entries_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_entries_organization_happened" ON "audit_entries" USING btree ("organization_id","happened_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "audit_entries_organization_doer" ON "audit_entries" USING btree ("organization_id","doer_user_id","happened_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
-- Written by hand (drizzle-kit can't): audit entries are never changed or removed (see the ADR on
-- keeping audit entries). Every UPDATE, DELETE and TRUNCATE is refused, except a DELETE in a
-- transaction that first ran `SET LOCAL paperstack.audit_cleanup = 'on'`: the cleanup sweep's.
-- A setting left by an earlier transaction of the same connection reads as '' and refuses too.
CREATE FUNCTION audit_entries_unchangeable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('paperstack.audit_cleanup', true) = 'on' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'Audit entries can''t be changed or removed (%)', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END
$$;--> statement-breakpoint
CREATE TRIGGER "audit_entries_unchangeable" BEFORE UPDATE OR DELETE ON "audit_entries" FOR EACH ROW EXECUTE FUNCTION audit_entries_unchangeable();--> statement-breakpoint
CREATE TRIGGER "audit_entries_no_truncate" BEFORE TRUNCATE ON "audit_entries" FOR EACH STATEMENT EXECUTE FUNCTION audit_entries_unchangeable();
