CREATE TABLE "document_select_values" (
	"document_id" uuid NOT NULL,
	"field_id" uuid NOT NULL,
	"option_id" uuid NOT NULL,
	CONSTRAINT "document_select_values_pkey" PRIMARY KEY("document_id","field_id","option_id")
);
--> statement-breakpoint
ALTER TABLE "document_select_values" ADD CONSTRAINT "document_select_values_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_select_values" ADD CONSTRAINT "document_select_values_field_id_fields_id_fk" FOREIGN KEY ("field_id") REFERENCES "public"."fields"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_select_values" ADD CONSTRAINT "document_select_values_option_id_field_options_id_fk" FOREIGN KEY ("option_id") REFERENCES "public"."field_options"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "document_select_values_option_document" ON "document_select_values" USING btree ("option_id","document_id");