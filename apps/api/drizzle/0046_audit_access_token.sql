ALTER TABLE "audit_entries" ADD COLUMN "access_token_id" text;--> statement-breakpoint
ALTER TABLE "audit_entries" ADD COLUMN "access_token_name" text;--> statement-breakpoint
ALTER TABLE "audit_entries" ADD COLUMN "access_token_hint" text;--> statement-breakpoint
CREATE INDEX "audit_entries_organization_access_token" ON "audit_entries" USING btree ("organization_id","access_token_id","happened_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE "audit_entries"."access_token_id" is not null;--> statement-breakpoint
ALTER TABLE "audit_entries" ADD CONSTRAINT "audit_entries_access_token_whole" CHECK (("audit_entries"."access_token_id" is null) = ("audit_entries"."access_token_name" is null) and ("audit_entries"."access_token_id" is null) = ("audit_entries"."access_token_hint" is null));