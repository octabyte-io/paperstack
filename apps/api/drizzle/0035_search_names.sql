-- Written by hand (drizzle-kit can't): unaccent, to fold accents away (trusted, so the database's
-- owner may create it; pg_trgm and btree_gin came with the field filter), and search_fold, which
-- turns text into what search compares: lowercased, without accents, punctuation as spaces.
-- unaccent itself is only STABLE (its dictionary could change), so it can't make a stored column;
-- search_fold names the dictionary with its schema and is declared IMMUTABLE. The pg_c_utf8
-- collation makes lowercasing and "punctuation" follow Unicode whatever the database's locale.
CREATE EXTENSION IF NOT EXISTS unaccent SCHEMA public;--> statement-breakpoint
CREATE FUNCTION search_fold(text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
RETURN regexp_replace(lower(public.unaccent('public.unaccent'::regdictionary, $1) COLLATE "pg_c_utf8"), '[[:punct:][:space:]]+', ' ', 'g');--> statement-breakpoint
-- Generated. Stored: Postgres 18 makes generated columns virtual unless told, and a virtual one
-- can't be indexed. Filling it for documents already there applies the upgrade by itself.
ALTER TABLE "documents" ADD COLUMN "search_names" text GENERATED ALWAYS AS (search_fold("documents"."title" || ' ' || "documents"."file_name" || ' ' || "documents"."description")) STORED NOT NULL;--> statement-breakpoint
CREATE INDEX "documents_search" ON "documents" USING gin ("organization_id","search_names" gin_trgm_ops) WHERE "documents"."deleted_at" is null;