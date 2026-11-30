CREATE TABLE "document_people" (
	"document_id" uuid NOT NULL,
	"membership_id" uuid NOT NULL,
	"level" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_people_document_id_membership_id_pk" PRIMARY KEY("document_id","membership_id"),
	CONSTRAINT "document_people_level_known" CHECK ("document_people"."level" in ('view', 'download', 'upload', 'edit', 'delete', 'manage'))
);
--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "limited" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "document_people" ADD CONSTRAINT "document_people_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_people" ADD CONSTRAINT "document_people_membership_id_memberships_id_fk" FOREIGN KEY ("membership_id") REFERENCES "public"."memberships"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "document_people_membership" ON "document_people" USING btree ("membership_id");