ALTER TABLE "organizations" ADD COLUMN "slug" text;--> statement-breakpoint
CREATE UNIQUE INDEX "organizations_slug_unique" ON "organizations" USING btree ("slug");--> statement-breakpoint
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_slug_format" CHECK (char_length("organizations"."slug") between 3 and 50 and "organizations"."slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$');