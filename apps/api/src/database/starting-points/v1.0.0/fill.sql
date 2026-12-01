-- What a v1.0.0 install (PaperStack 1.0.0) left behind on top of v0.12's, written against
-- v1.0.0's own tables (last migration 0071_unfinished_upgrades, unchanged since 0.12.0), Auto-tag's
-- (0001_file_version, unchanged), OCR's (0004_missing_languages, unchanged) and AI's
-- (0008_runs_of_list_actions, unchanged). FROZEN: never edit this file; it is the record of that
-- version.
-- 1.0.0 added no table or column, so its fill only records that PaperStack 1.0.0 started on the
-- database.
insert into paperstack_versions (version, last_started_at)
values ('1.0.0', '2026-12-01T08:00:00Z');
