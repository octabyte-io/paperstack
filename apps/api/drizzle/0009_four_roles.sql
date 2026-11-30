ALTER TABLE "memberships" DROP CONSTRAINT "memberships_role_known";--> statement-breakpoint
ALTER TABLE "invites" DROP CONSTRAINT "invites_role_known";--> statement-breakpoint
CREATE UNIQUE INDEX "memberships_one_owner" ON "memberships" USING btree ("organization_id") WHERE "memberships"."role" = 'owner';--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_role_known" CHECK ("memberships"."role" in ('owner', 'admin', 'member', 'viewer'));--> statement-breakpoint
ALTER TABLE "invites" ADD CONSTRAINT "invites_role_known" CHECK ("invites"."role" in ('owner', 'admin', 'member', 'viewer'));