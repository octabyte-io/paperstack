-- Each version's file text. Its words are split with public.search_words, the text search
-- configuration search ranks names with (unaccent, then simple), named on every row.
CREATE TABLE "document_version_texts" (
	"version_id" uuid NOT NULL,
	"source" text NOT NULL,
	"organization_id" uuid NOT NULL,
	"config" "regconfig" NOT NULL,
	"body" text NOT NULL,
	"tsv" "tsvector",
	"failed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_version_texts_version_id_source_pk" PRIMARY KEY("version_id","source"),
	CONSTRAINT "document_version_texts_source" CHECK ("document_version_texts"."source" in ('file')),
	CONSTRAINT "document_version_texts_read_or_failed" CHECK (("document_version_texts"."failed_at" is null) = ("document_version_texts"."tsv" is not null)),
	CONSTRAINT "document_version_texts_failed_empty" CHECK ("document_version_texts"."failed_at" is null or "document_version_texts"."body" = '')
);
--> statement-breakpoint
ALTER TABLE "document_version_texts" ADD CONSTRAINT "document_version_texts_version_id_document_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."document_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_version_texts" ADD CONSTRAINT "document_version_texts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "document_version_texts_tsv" ON "document_version_texts" USING gin ("tsv");