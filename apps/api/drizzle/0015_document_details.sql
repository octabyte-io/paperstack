-- Generated, then rewritten by hand: drizzle-kit would drop `name` and add an empty `file_name`.
-- Instead `name` is renamed to `file_name`, and the new required title and updated-by are
-- backfilled before they are made NOT NULL, so every existing document keeps its file.
ALTER TABLE "documents" DROP CONSTRAINT "documents_name_length";--> statement-breakpoint
DROP INDEX "documents_list";--> statement-breakpoint
ALTER TABLE "documents" RENAME COLUMN "name" TO "file_name";--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "title" text;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "description" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "updated_by" uuid;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "deleted_by" uuid;--> statement-breakpoint
-- The title is the file name without its extension (the last dot and what follows, unless the dot
-- starts the name), trimmed at the end; upload sets new titles by the same rule.
UPDATE "documents" SET "title" = regexp_replace("file_name", '^(.+?)\s*\.[^.]*$', '\1'), "updated_by" = "created_by";--> statement-breakpoint
ALTER TABLE "documents" ALTER COLUMN "title" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "documents" ALTER COLUMN "updated_by" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_deleted_by_users_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "documents_trash" ON "documents" USING btree ("organization_id","deleted_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE "documents"."deleted_at" is not null;--> statement-breakpoint
CREATE INDEX "documents_list" ON "documents" USING btree ("organization_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE "documents"."deleted_at" is null;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_title_length" CHECK (char_length("documents"."title") between 1 and 255);--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_file_name_length" CHECK (char_length("documents"."file_name") between 1 and 255);--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_description_length" CHECK (char_length("documents"."description") between 0 and 2000);--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_deleted_together" CHECK (("documents"."deleted_at" is null) = ("documents"."deleted_by" is null));
