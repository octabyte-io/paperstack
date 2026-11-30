CREATE TABLE "document_yes_no_values" (
	"document_id" uuid NOT NULL,
	"field_id" uuid NOT NULL,
	"value" boolean NOT NULL,
	CONSTRAINT "document_yes_no_values_pkey" PRIMARY KEY("document_id","field_id")
);
--> statement-breakpoint
ALTER TABLE "fields" DROP CONSTRAINT "fields_type_known";--> statement-breakpoint
ALTER TABLE "document_yes_no_values" ADD CONSTRAINT "document_yes_no_values_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_yes_no_values" ADD CONSTRAINT "document_yes_no_values_field_id_fields_id_fk" FOREIGN KEY ("field_id") REFERENCES "public"."fields"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "document_yes_no_values_field_value" ON "document_yes_no_values" USING btree ("field_id","value");--> statement-breakpoint
ALTER TABLE "fields" ADD CONSTRAINT "fields_type_known" CHECK ("fields"."type" in ('text', 'number', 'user', 'select', 'multi_select', 'date', 'link', 'yes_no'));