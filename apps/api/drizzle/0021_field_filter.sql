-- Written by hand (drizzle-kit can't): the extensions the trigram index needs, pg_trgm for the
-- trigrams and btree_gin for the field id beside them. Both are trusted, so the database's owner
-- may create them.
CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS btree_gin;--> statement-breakpoint
DROP INDEX "document_number_values_field_value";--> statement-breakpoint
DROP INDEX "document_text_values_field_value";--> statement-breakpoint
CREATE INDEX "document_number_values_field_value_document" ON "document_number_values" USING btree ("field_id","value","document_id");--> statement-breakpoint
CREATE INDEX "document_text_values_field_value_document" ON "document_text_values" USING btree ("field_id","value","document_id");--> statement-breakpoint
CREATE INDEX "document_text_values_field_value_trigrams" ON "document_text_values" USING gin ("field_id",lower("value") gin_trgm_ops);--> statement-breakpoint
-- Written by hand (drizzle-kit can't): how a field's values spread, so the planner can judge how
-- many documents a condition on one field keeps.
CREATE STATISTICS "document_text_values_field_value_stats" ON "field_id", "value" FROM "document_text_values";--> statement-breakpoint
CREATE STATISTICS "document_number_values_field_value_stats" ON "field_id", "value" FROM "document_number_values";
