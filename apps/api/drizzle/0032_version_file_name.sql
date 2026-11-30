-- Generated, then rewritten by hand: drizzle-kit would add a required `file_name` that existing
-- versions can't fill. Instead it is added empty, filled from the document's current file name (the
-- best guess available), then made NOT NULL. Existing versions keep no Change note.
ALTER TABLE "document_versions" ADD COLUMN "file_name" text;--> statement-breakpoint
UPDATE "document_versions" SET "file_name" = "documents"."file_name" FROM "documents" WHERE "documents"."id" = "document_versions"."document_id";--> statement-breakpoint
ALTER TABLE "document_versions" ALTER COLUMN "file_name" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "document_versions" ADD COLUMN "change_note" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_file_name_length" CHECK (char_length("document_versions"."file_name") between 1 and 255);--> statement-breakpoint
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_change_note_length" CHECK (char_length("document_versions"."change_note") between 0 and 255);
