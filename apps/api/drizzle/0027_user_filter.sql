DROP INDEX "document_user_values_field_user";--> statement-breakpoint
CREATE INDEX "document_user_values_field_user_document" ON "document_user_values" USING btree ("field_id","user_id","document_id");--> statement-breakpoint
-- Written by hand (drizzle-kit can't): how a field's users spread, so the planner can judge how
-- many documents a condition on one field keeps.
CREATE STATISTICS "document_user_values_field_user_stats" ON "field_id", "user_id" FROM "document_user_values";
