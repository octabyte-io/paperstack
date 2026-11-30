DROP INDEX "document_date_time_values_field_value";--> statement-breakpoint
DROP INDEX "document_date_values_field_value";--> statement-breakpoint
DROP INDEX "document_yes_no_values_field_value";--> statement-breakpoint
CREATE INDEX "document_date_time_values_field_value_document" ON "document_date_time_values" USING btree ("field_id","value","document_id");--> statement-breakpoint
CREATE INDEX "document_date_values_field_value_document" ON "document_date_values" USING btree ("field_id","value","document_id");--> statement-breakpoint
CREATE INDEX "document_link_values_field_value_trigrams" ON "document_link_values" USING gin ("field_id",lower("value") gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "document_yes_no_values_field_value_document" ON "document_yes_no_values" USING btree ("field_id","value","document_id");--> statement-breakpoint
-- Written by hand (drizzle-kit can't): how a field's values spread, so the planner can judge how
-- many documents a condition on one field keeps.
CREATE STATISTICS "document_date_values_field_value_stats" ON "field_id", "value" FROM "document_date_values";--> statement-breakpoint
CREATE STATISTICS "document_date_time_values_field_value_stats" ON "field_id", "value" FROM "document_date_time_values";--> statement-breakpoint
CREATE STATISTICS "document_link_values_field_value_stats" ON "field_id", "value" FROM "document_link_values";--> statement-breakpoint
CREATE STATISTICS "document_yes_no_values_field_value_stats" ON "field_id", "value" FROM "document_yes_no_values";
