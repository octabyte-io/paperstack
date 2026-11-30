CREATE TABLE "document_date_time_values" (
	"document_id" uuid NOT NULL,
	"field_id" uuid NOT NULL,
	"value" timestamp with time zone NOT NULL,
	CONSTRAINT "document_date_time_values_pkey" PRIMARY KEY("document_id","field_id"),
	CONSTRAINT "document_date_time_values_year" CHECK ("document_date_time_values"."value" between '1000-01-01T00:00:00Z' and '9999-12-31T23:59:00Z'),
	CONSTRAINT "document_date_time_values_whole_minute" CHECK ("document_date_time_values"."value" = date_trunc('minute', "document_date_time_values"."value", 'UTC'))
);
--> statement-breakpoint
ALTER TABLE "fields" DROP CONSTRAINT "fields_type_known";--> statement-breakpoint
ALTER TABLE "document_date_time_values" ADD CONSTRAINT "document_date_time_values_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_date_time_values" ADD CONSTRAINT "document_date_time_values_field_id_fields_id_fk" FOREIGN KEY ("field_id") REFERENCES "public"."fields"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "document_date_time_values_field_value" ON "document_date_time_values" USING btree ("field_id","value");--> statement-breakpoint
ALTER TABLE "fields" ADD CONSTRAINT "fields_type_known" CHECK ("fields"."type" in ('text', 'number', 'user', 'select', 'multi_select', 'date', 'date_time', 'link', 'yes_no'));