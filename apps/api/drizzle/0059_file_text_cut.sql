-- Generated, then given a fill by hand: file text saved before `cut` was kept is marked cut when
-- its body is as long as the 1,000,000-character cut leaves it (counted in UTF-16 units, as the
-- api cuts it: 1,000,000, or 999,999 when the cut would have split a character in two). A text
-- halved because Postgres refused its words, or cut at the reader's output cap, can't be told from
-- a short one afterwards, so it stays not cut.
ALTER TABLE "document_version_texts" ADD COLUMN "cut" boolean DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE "document_version_texts" SET "cut" = true WHERE "failed_at" IS NULL AND char_length("body") >= 500000 AND char_length("body") + regexp_count("body", '[\U00010000-\U0010FFFF]') IN (999999, 1000000);--> statement-breakpoint
ALTER TABLE "document_version_texts" ADD CONSTRAINT "document_version_texts_failed_not_cut" CHECK ("document_version_texts"."failed_at" is null or not "document_version_texts"."cut");
