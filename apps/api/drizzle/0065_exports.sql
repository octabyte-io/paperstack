CREATE TABLE "exports" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"membership_id" uuid NOT NULL,
	"started_by" uuid NOT NULL,
	"origin" text NOT NULL,
	"scope" text NOT NULL,
	"folder_id" uuid,
	"document_ids" uuid[],
	"scope_name" text NOT NULL,
	"versions" text NOT NULL,
	"state" text DEFAULT 'waiting' NOT NULL,
	"document_count" integer DEFAULT 0 NOT NULL,
	"left_out_count" integer DEFAULT 0 NOT NULL,
	"documents_done" integer DEFAULT 0 NOT NULL,
	"bytes_written" bigint DEFAULT 0 NOT NULL,
	"file_name" text,
	"storage_key" text,
	"size_bytes" bigint,
	"problem" text,
	"as_of" timestamp with time zone,
	"tries" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"running_at" timestamp with time zone,
	"ready_at" timestamp with time zone,
	"keep_until" timestamp with time zone,
	"finished_at" timestamp with time zone,
	CONSTRAINT "exports_state_known" CHECK ("exports"."state" in ('waiting', 'running', 'ready', 'failed', 'cancelled', 'expired')),
	CONSTRAINT "exports_origin_known" CHECK ("exports"."origin" in ('web', 'command_line')),
	CONSTRAINT "exports_scope_known" CHECK ("exports"."scope" in ('organization', 'folder', 'selection')),
	CONSTRAINT "exports_versions_known" CHECK ("exports"."versions" in ('all', 'current')),
	CONSTRAINT "exports_scope_whole" CHECK (("exports"."scope" = 'selection') = ("exports"."document_ids" is not null)),
	CONSTRAINT "exports_counts" CHECK ("exports"."document_count" >= 0 and "exports"."left_out_count" >= 0 and "exports"."documents_done" between 0 and "exports"."document_count" and "exports"."bytes_written" >= 0 and "exports"."tries" >= 0),
	CONSTRAINT "exports_ready_whole" CHECK ("exports"."state" <> 'ready' or ("exports"."storage_key" is not null and "exports"."size_bytes" is not null and "exports"."file_name" is not null and "exports"."ready_at" is not null and "exports"."keep_until" is not null))
);
--> statement-breakpoint
ALTER TABLE "exports" ADD CONSTRAINT "exports_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exports" ADD CONSTRAINT "exports_membership_id_memberships_id_fk" FOREIGN KEY ("membership_id") REFERENCES "public"."memberships"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exports" ADD CONSTRAINT "exports_started_by_users_id_fk" FOREIGN KEY ("started_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exports" ADD CONSTRAINT "exports_folder_id_folders_id_fk" FOREIGN KEY ("folder_id") REFERENCES "public"."folders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "exports_membership" ON "exports" USING btree ("membership_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "exports_state" ON "exports" USING btree ("state","created_at");