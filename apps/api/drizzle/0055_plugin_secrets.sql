CREATE TABLE "plugin_secrets" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"installed_plugin_id" uuid NOT NULL,
	"key" text NOT NULL,
	"value" text NOT NULL,
	"set_by" uuid NOT NULL,
	"set_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "plugin_secrets" ADD CONSTRAINT "plugin_secrets_installed_plugin_id_installed_plugins_id_fk" FOREIGN KEY ("installed_plugin_id") REFERENCES "public"."installed_plugins"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plugin_secrets" ADD CONSTRAINT "plugin_secrets_set_by_users_id_fk" FOREIGN KEY ("set_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "plugin_secrets_installed_plugin_key_unique" ON "plugin_secrets" USING btree ("installed_plugin_id","key");