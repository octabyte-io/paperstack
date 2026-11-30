CREATE TABLE "document_user_values" (
	"document_id" uuid NOT NULL,
	"field_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "document_user_values_pkey" PRIMARY KEY("document_id","field_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "fields" DROP CONSTRAINT "fields_type_known";--> statement-breakpoint
ALTER TABLE "fields" ADD COLUMN "allow_multiple" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "document_user_values" ADD CONSTRAINT "document_user_values_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_user_values" ADD CONSTRAINT "document_user_values_field_id_fields_id_fk" FOREIGN KEY ("field_id") REFERENCES "public"."fields"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_user_values" ADD CONSTRAINT "document_user_values_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "document_user_values_field_user" ON "document_user_values" USING btree ("field_id","user_id");--> statement-breakpoint
ALTER TABLE "fields" ADD CONSTRAINT "fields_allow_multiple_user_only" CHECK (not "fields"."allow_multiple" or "fields"."type" = 'user');--> statement-breakpoint
ALTER TABLE "fields" ADD CONSTRAINT "fields_type_known" CHECK ("fields"."type" in ('text', 'number', 'user'));