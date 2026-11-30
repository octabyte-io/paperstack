-- Generated, then put in order by hand (the column is added before the key that names it): plugin
-- text is kept beside file text (ADR 0114), one row per version per plugin name. Existing rows are
-- all file text and stay as they are, with an empty plugin name.
ALTER TABLE "document_version_texts" ADD COLUMN "plugin_name" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "document_version_texts" DROP CONSTRAINT "document_version_texts_source";--> statement-breakpoint
ALTER TABLE "document_version_texts" DROP CONSTRAINT "document_version_texts_version_id_source_pk";--> statement-breakpoint
ALTER TABLE "document_version_texts" ADD CONSTRAINT "document_version_texts_version_id_source_plugin_name_pk" PRIMARY KEY("version_id","source","plugin_name");--> statement-breakpoint
ALTER TABLE "document_version_texts" ADD CONSTRAINT "document_version_texts_plugin_named" CHECK (("document_version_texts"."source" = 'plugin') = ("document_version_texts"."plugin_name" <> ''));--> statement-breakpoint
ALTER TABLE "document_version_texts" ADD CONSTRAINT "document_version_texts_plugin_not_failed" CHECK ("document_version_texts"."source" = 'file' or "document_version_texts"."failed_at" is null);--> statement-breakpoint
ALTER TABLE "document_version_texts" ADD CONSTRAINT "document_version_texts_source" CHECK ("document_version_texts"."source" in ('file', 'plugin'));
