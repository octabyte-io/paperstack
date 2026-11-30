CREATE TABLE "folder_people" (
	"folder_id" uuid NOT NULL,
	"membership_id" uuid NOT NULL,
	"level" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "folder_people_folder_id_membership_id_pk" PRIMARY KEY("folder_id","membership_id"),
	CONSTRAINT "folder_people_level_known" CHECK ("folder_people"."level" in ('view', 'download', 'upload', 'edit', 'delete', 'manage'))
);
--> statement-breakpoint
DROP INDEX "folders_name_unique";--> statement-breakpoint
ALTER TABLE "folders" ADD COLUMN "limited" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "folder_people" ADD CONSTRAINT "folder_people_folder_id_folders_id_fk" FOREIGN KEY ("folder_id") REFERENCES "public"."folders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "folder_people" ADD CONSTRAINT "folder_people_membership_id_memberships_id_fk" FOREIGN KEY ("membership_id") REFERENCES "public"."memberships"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "folder_people_membership" ON "folder_people" USING btree ("membership_id");--> statement-breakpoint
CREATE INDEX "folders_place" ON "folders" USING btree ("organization_id","parent_id",lower("name"));