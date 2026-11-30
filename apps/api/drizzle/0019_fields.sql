CREATE TABLE "document_number_values" (
	"document_id" uuid NOT NULL,
	"field_id" uuid NOT NULL,
	"value" numeric NOT NULL,
	CONSTRAINT "document_number_values_pkey" PRIMARY KEY("document_id","field_id"),
	CONSTRAINT "document_number_values_range" CHECK ("document_number_values"."value" between -99999999999.9999 and 99999999999.9999)
);
--> statement-breakpoint
CREATE TABLE "document_text_values" (
	"document_id" uuid NOT NULL,
	"field_id" uuid NOT NULL,
	"value" text NOT NULL,
	CONSTRAINT "document_text_values_pkey" PRIMARY KEY("document_id","field_id"),
	CONSTRAINT "document_text_values_length" CHECK (char_length("document_text_values"."value") between 1 and 255)
);
--> statement-breakpoint
CREATE TABLE "fields" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"position" integer NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fields_name_length" CHECK (char_length("fields"."name") between 1 and 50),
	CONSTRAINT "fields_type_known" CHECK ("fields"."type" in ('text', 'number'))
);
--> statement-breakpoint
ALTER TABLE "document_number_values" ADD CONSTRAINT "document_number_values_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_number_values" ADD CONSTRAINT "document_number_values_field_id_fields_id_fk" FOREIGN KEY ("field_id") REFERENCES "public"."fields"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_text_values" ADD CONSTRAINT "document_text_values_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_text_values" ADD CONSTRAINT "document_text_values_field_id_fields_id_fk" FOREIGN KEY ("field_id") REFERENCES "public"."fields"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fields" ADD CONSTRAINT "fields_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fields" ADD CONSTRAINT "fields_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "document_number_values_field_value" ON "document_number_values" USING btree ("field_id","value");--> statement-breakpoint
CREATE INDEX "document_text_values_field_value" ON "document_text_values" USING btree ("field_id","value");--> statement-breakpoint
CREATE UNIQUE INDEX "fields_organization_name_unique" ON "fields" USING btree ("organization_id",lower("name"));--> statement-breakpoint
CREATE INDEX "fields_organization_position" ON "fields" USING btree ("organization_id","position");