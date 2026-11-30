CREATE TABLE "plugin_settings" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"installed_plugin_id" uuid NOT NULL,
	"key" text NOT NULL,
	"value" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "plugin_settings" ADD CONSTRAINT "plugin_settings_installed_plugin_id_installed_plugins_id_fk" FOREIGN KEY ("installed_plugin_id") REFERENCES "public"."installed_plugins"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "plugin_settings_installed_plugin_key_unique" ON "plugin_settings" USING btree ("installed_plugin_id","key");