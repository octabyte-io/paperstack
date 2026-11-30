CREATE TABLE "document_date_values" (
	"document_id" uuid NOT NULL,
	"field_id" uuid NOT NULL,
	"value" date NOT NULL,
	CONSTRAINT "document_date_values_pkey" PRIMARY KEY("document_id","field_id"),
	CONSTRAINT "document_date_values_year" CHECK ("document_date_values"."value" between '1000-01-01' and '9999-12-31')
);
--> statement-breakpoint
ALTER TABLE "fields" DROP CONSTRAINT "fields_type_known";--> statement-breakpoint
ALTER TABLE "document_date_values" ADD CONSTRAINT "document_date_values_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_date_values" ADD CONSTRAINT "document_date_values_field_id_fields_id_fk" FOREIGN KEY ("field_id") REFERENCES "public"."fields"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "document_date_values_field_value" ON "document_date_values" USING btree ("field_id","value");--> statement-breakpoint
ALTER TABLE "fields" ADD CONSTRAINT "fields_type_known" CHECK ("fields"."type" in ('text', 'number', 'user', 'select', 'multi_select', 'date'));