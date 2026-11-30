CREATE TABLE "plugin_job_items" (
	"run_id" uuid NOT NULL,
	"item" text NOT NULL,
	"position" integer NOT NULL,
	"state" text DEFAULT 'waiting' NOT NULL,
	"error" text,
	CONSTRAINT "plugin_job_items_run_id_item_pk" PRIMARY KEY("run_id","item"),
	CONSTRAINT "plugin_job_items_state_known" CHECK ("plugin_job_items"."state" in ('waiting', 'running', 'done', 'failed')),
	CONSTRAINT "plugin_job_items_error_short" CHECK (char_length("plugin_job_items"."error") <= 500)
);
--> statement-breakpoint
CREATE TABLE "plugin_job_runs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"installed_plugin_id" uuid NOT NULL,
	"plugin_name" text NOT NULL,
	"job" text NOT NULL,
	"input" jsonb NOT NULL,
	"dedupe_key" text,
	"started_how" text NOT NULL,
	"command" text,
	"started_by" uuid,
	"state" text DEFAULT 'waiting' NOT NULL,
	"item_count" integer DEFAULT 0 NOT NULL,
	"done_count" integer DEFAULT 0 NOT NULL,
	"failed_count" integer DEFAULT 0 NOT NULL,
	"problem" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	CONSTRAINT "plugin_job_runs_state_known" CHECK ("plugin_job_runs"."state" in ('waiting', 'running', 'finished', 'finished_with_failures', 'failed', 'stopped')),
	CONSTRAINT "plugin_job_runs_started_how_known" CHECK ("plugin_job_runs"."started_how" in ('command', 'event', 'turn_on', 'retry')),
	CONSTRAINT "plugin_job_runs_command_whole" CHECK (("plugin_job_runs"."started_how" = 'command') = ("plugin_job_runs"."command" is not null)),
	CONSTRAINT "plugin_job_runs_counts" CHECK ("plugin_job_runs"."done_count" >= 0 and "plugin_job_runs"."failed_count" >= 0 and "plugin_job_runs"."done_count" + "plugin_job_runs"."failed_count" <= "plugin_job_runs"."item_count")
);
--> statement-breakpoint
ALTER TABLE "plugin_job_items" ADD CONSTRAINT "plugin_job_items_run_id_plugin_job_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."plugin_job_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plugin_job_runs" ADD CONSTRAINT "plugin_job_runs_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plugin_job_runs" ADD CONSTRAINT "plugin_job_runs_installed_plugin_id_installed_plugins_id_fk" FOREIGN KEY ("installed_plugin_id") REFERENCES "public"."installed_plugins"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plugin_job_runs" ADD CONSTRAINT "plugin_job_runs_started_by_users_id_fk" FOREIGN KEY ("started_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "plugin_job_runs_live_key_unique" ON "plugin_job_runs" USING btree ("installed_plugin_id","dedupe_key") WHERE "plugin_job_runs"."state" in ('waiting', 'running') and "plugin_job_runs"."dedupe_key" is not null;--> statement-breakpoint
CREATE INDEX "plugin_job_runs_installed_plugin" ON "plugin_job_runs" USING btree ("installed_plugin_id","created_at");