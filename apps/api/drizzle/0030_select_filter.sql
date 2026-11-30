-- Written by hand (drizzle-kit can't): how a field's chosen options spread, so the planner can judge
-- how many documents a select or multi-select condition on one field keeps, as for every other
-- value table. Links keep no B-tree on their value (a long link could pass the largest entry
-- Postgres takes) and users keep their (field, user, document) index: both stay as they are.
CREATE STATISTICS "document_select_values_field_option_stats" ON "field_id", "option_id" FROM "document_select_values";
