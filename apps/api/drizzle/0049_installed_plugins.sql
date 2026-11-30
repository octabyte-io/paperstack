CREATE TABLE "installed_plugins" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"version" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"installed_by" uuid NOT NULL,
	"installed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"switched_by" uuid,
	"switched_at" timestamp with time zone,
	"approved_scopes" text[] DEFAULT '{}'::text[] NOT NULL,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	CONSTRAINT "installed_plugins_switched_together" CHECK (("installed_plugins"."switched_by" is null) = ("installed_plugins"."switched_at" is null)),
	CONSTRAINT "installed_plugins_approved_together" CHECK (("installed_plugins"."approved_by" is null) = ("installed_plugins"."approved_at" is null)),
	CONSTRAINT "installed_plugins_approved_scopes_known" CHECK ("installed_plugins"."approved_scopes" <@ array['documents:read', 'documents:write', 'folders:write', 'tags:write', 'fields:write', 'access:write', 'trash:delete', 'team:read', 'audit:read']::text[])
);
--> statement-breakpoint
ALTER TABLE "audit_entries" DROP CONSTRAINT "audit_entries_subject_kind_known";--> statement-breakpoint
ALTER TABLE "events" DROP CONSTRAINT "events_subject_kind_known";--> statement-breakpoint
ALTER TABLE "installed_plugins" ADD CONSTRAINT "installed_plugins_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "installed_plugins" ADD CONSTRAINT "installed_plugins_installed_by_users_id_fk" FOREIGN KEY ("installed_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "installed_plugins" ADD CONSTRAINT "installed_plugins_switched_by_users_id_fk" FOREIGN KEY ("switched_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "installed_plugins" ADD CONSTRAINT "installed_plugins_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "installed_plugins_organization_name_unique" ON "installed_plugins" USING btree ("organization_id","name");--> statement-breakpoint
ALTER TABLE "audit_entries" ADD CONSTRAINT "audit_entries_subject_kind_known" CHECK ("audit_entries"."subject_kind" in ('document', 'folder', 'tag', 'field', 'option', 'invite', 'person', 'organization', 'access_token', 'plugin'));--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_subject_kind_known" CHECK ("events"."subject_kind" in ('document', 'folder', 'tag', 'field', 'option', 'invite', 'membership', 'organization', 'plugin'));