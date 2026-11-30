CREATE TABLE "plugin_tokens" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"installed_plugin_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "audit_entries" DROP CONSTRAINT "audit_entries_doer_kind_known";--> statement-breakpoint
ALTER TABLE "events" DROP CONSTRAINT "events_doer_kind_known";--> statement-breakpoint
ALTER TABLE "audit_entries" ADD COLUMN "doer_plugin_name" text;--> statement-breakpoint
ALTER TABLE "audit_entries" ADD COLUMN "doer_plugin_version" text;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "doer_plugin_name" text;--> statement-breakpoint
ALTER TABLE "plugin_tokens" ADD CONSTRAINT "plugin_tokens_installed_plugin_id_installed_plugins_id_fk" FOREIGN KEY ("installed_plugin_id") REFERENCES "public"."installed_plugins"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "plugin_tokens_token_hash_unique" ON "plugin_tokens" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "plugin_tokens_installed_plugin" ON "plugin_tokens" USING btree ("installed_plugin_id");--> statement-breakpoint
ALTER TABLE "audit_entries" ADD CONSTRAINT "audit_entries_plugin_doer_whole" CHECK (("audit_entries"."doer_kind" = 'plugin') = ("audit_entries"."doer_plugin_name" is not null) and ("audit_entries"."doer_plugin_name" is null) = ("audit_entries"."doer_plugin_version" is null));--> statement-breakpoint
ALTER TABLE "audit_entries" ADD CONSTRAINT "audit_entries_doer_kind_known" CHECK ("audit_entries"."doer_kind" in ('person', 'plugin', 'system', 'not_signed_in'));--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_plugin_doer_whole" CHECK (("events"."doer_kind" = 'plugin') = ("events"."doer_plugin_name" is not null));--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_doer_kind_known" CHECK ("events"."doer_kind" in ('person', 'plugin', 'system', 'not_signed_in'));