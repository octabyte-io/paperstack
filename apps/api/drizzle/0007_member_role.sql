ALTER TABLE "memberships" DROP CONSTRAINT "memberships_role_known";--> statement-breakpoint
CREATE INDEX "memberships_list" ON "memberships" USING btree ("organization_id","created_at","id");--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_role_known" CHECK ("memberships"."role" in ('owner', 'member'));