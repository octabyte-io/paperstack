CREATE TABLE "page_texts" (
	"organization_id" uuid DEFAULT nullif(current_setting('paperstack.organization_id', true), '')::uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"version_number" integer NOT NULL,
	"page" integer NOT NULL,
	"text" text NOT NULL,
	"read_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "page_texts_organization_id_document_id_version_number_page_pk" PRIMARY KEY("organization_id","document_id","version_number","page")
);
