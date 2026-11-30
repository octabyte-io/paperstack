CREATE TABLE "tagged_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid DEFAULT nullif(current_setting('paperstack.organization_id', true), '')::uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"tag_name" text NOT NULL,
	"reason" text NOT NULL,
	"tagged_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "tagged_documents_document_idx" ON "tagged_documents" USING btree ("organization_id","document_id");