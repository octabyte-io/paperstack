CREATE TABLE "document_link_values" (
	"document_id" uuid NOT NULL,
	"field_id" uuid NOT NULL,
	"value" text NOT NULL,
	CONSTRAINT "document_link_values_pkey" PRIMARY KEY("document_id","field_id"),
	CONSTRAINT "document_link_values_length" CHECK (char_length("document_link_values"."value") between 1 and 2000)
);
--> statement-breakpoint
ALTER TABLE "fields" DROP CONSTRAINT "fields_type_known";--> statement-breakpoint
ALTER TABLE "document_link_values" ADD CONSTRAINT "document_link_values_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_link_values" ADD CONSTRAINT "document_link_values_field_id_fields_id_fk" FOREIGN KEY ("field_id") REFERENCES "public"."fields"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "document_link_values_field_document" ON "document_link_values" USING btree ("field_id","document_id");--> statement-breakpoint
ALTER TABLE "fields" ADD CONSTRAINT "fields_type_known" CHECK ("fields"."type" in ('text', 'number', 'user', 'select', 'multi_select', 'date', 'link'));