CREATE TABLE "ocr_statuses" (
	"organization_id" uuid DEFAULT nullif(current_setting('paperstack.organization_id', true), '')::uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"version_number" integer NOT NULL,
	"status" text NOT NULL,
	"reason" text,
	"note" text,
	"note_numbers" jsonb,
	"languages" text[] DEFAULT '{}' NOT NULL,
	"pages" integer,
	"tries" integer DEFAULT 0 NOT NULL,
	"status_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"asked" boolean DEFAULT false NOT NULL,
	"text_saved_at" timestamp with time zone,
	CONSTRAINT "ocr_statuses_organization_id_version_id_pk" PRIMARY KEY("organization_id","version_id")
);
--> statement-breakpoint
CREATE INDEX "ocr_statuses_document_idx" ON "ocr_statuses" USING btree ("organization_id","document_id");