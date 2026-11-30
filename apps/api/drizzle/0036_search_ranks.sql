-- Written by hand (drizzle-kit can't): search_words, the text search configuration that ranks
-- search results, named everywhere it is used (never the database's default). It copies simple (no
-- stemming, no stop words, one setting for every language) and puts unaccent before it for words.
CREATE TEXT SEARCH CONFIGURATION public.search_words (COPY = pg_catalog.simple);--> statement-breakpoint
ALTER TEXT SEARCH CONFIGURATION public.search_words ALTER MAPPING FOR asciiword, asciihword, hword_asciipart, word, hword, hword_part, numword, numhword, hword_numpart WITH public.unaccent, pg_catalog.simple;--> statement-breakpoint
-- Generated and stored, like search_names; filling it for documents already there applies the
-- upgrade by itself.
ALTER TABLE "documents" ADD COLUMN "search_ranks" "tsvector" GENERATED ALWAYS AS (setweight(to_tsvector('public.search_words'::regconfig, search_fold("documents"."title")), 'A') || setweight(to_tsvector('public.search_words'::regconfig, search_fold("documents"."file_name")), 'B') || setweight(to_tsvector('public.search_words'::regconfig, search_fold("documents"."description")), 'C')) STORED NOT NULL;
