-- What a v0.11 install (OCR) left behind on top of v0.10's, written against v0.11's own tables
-- (last migration 0063_job_items_added), Auto-tag's (0001_file_version, unchanged) and OCR's (its
-- last plugin migration 0004_missing_languages, in its schema plugin_walk_ocr; the walk installs it
-- as walk-ocr). FROZEN: never edit this file; it is the record of that version.
-- The Owner installed OCR, ticked English and German, saved its secret "Walk key" (locked under the
-- test secrets key; it unlocks to "ocr walks the stages") and turned it on, then turned Auto-tag
-- back on. OCR read the words in the chair photo (whose file text had failed), keeping its status
-- and page text in its own data and handing the words in as its plugin text.
insert into installed_plugins (id, organization_id, name, version, enabled, installed_by,
                               installed_at, switched_by, switched_at, approved_scopes,
                               approved_by, approved_at)
values ('b2000000-0000-7000-8000-000000001101', 'a0000000-0000-7000-8000-000000000001',
        'walk-ocr', '0.2.0', true, 'a1000000-0000-7000-8000-000000000001',
        '2026-04-01T09:00:00Z', 'a1000000-0000-7000-8000-000000000001', '2026-04-01T09:05:00Z',
        array['documents:write'], 'a1000000-0000-7000-8000-000000000001',
        '2026-04-01T09:05:00Z');

update installed_plugins
set enabled = true, switched_by = 'a1000000-0000-7000-8000-000000000001',
    switched_at = '2026-04-01T09:10:00Z'
where id = 'b2000000-0000-7000-8000-000000000091';

insert into plugin_settings (id, installed_plugin_id, key, value)
values ('b3000000-0000-7000-8000-000000001101', 'b2000000-0000-7000-8000-000000001101',
        'languages', '["eng", "deu"]');

insert into plugin_secrets (id, installed_plugin_id, key, value, set_by, set_at)
values ('b4000000-0000-7000-8000-000000001101', 'b2000000-0000-7000-8000-000000001101', 'walkKey',
        'v1.ca778287.Sw8tDhm8rMByOPl-.Piiphz1IOE6ti0QTJ0PPU2DsxZi4PdARCzUOeHJ3Du4COXQv',
        'a1000000-0000-7000-8000-000000000001', '2026-04-01T09:02:00Z');

insert into plugin_walk_ocr.ocr_statuses (organization_id, version_id, document_id,
                                          version_number, status, languages, pages, status_at,
                                          finished_at, asked, text_saved_at, pages_in_file,
                                          pages_with_text)
values ('a0000000-0000-7000-8000-000000000001', 'a4000000-0000-7000-8000-000000000031',
        'a3000000-0000-7000-8000-000000000031', 1, 'done', array['eng', 'deu'], 1,
        '2026-04-01T09:20:00Z', '2026-04-01T09:20:00Z', true, '2026-04-01T09:20:00Z', 1, 1);

insert into plugin_walk_ocr.page_texts (organization_id, document_id, version_number, page, text,
                                        read_at)
values ('a0000000-0000-7000-8000-000000000001', 'a3000000-0000-7000-8000-000000000031', 1, 1,
        'Chairs from Bergen Office Supply', '2026-04-01T09:20:00Z');

insert into document_version_texts (version_id, source, plugin_name, organization_id, config,
                                    body, tsv, failed_at, created_at)
values ('a4000000-0000-7000-8000-000000000031', 'plugin', 'walk-ocr',
        'a0000000-0000-7000-8000-000000000001', 'public.search_words',
        'Chairs from Bergen Office Supply',
        to_tsvector('public.search_words', 'Chairs from Bergen Office Supply'), null,
        '2026-04-01T09:20:00Z');

insert into audit_entries (id, organization_id, happened_at, activity, doer_kind, doer_user_id,
                           doer_name, doer_email, subject_kind, subject_id, subject_name,
                           details, caused_by, started_count, ip, user_agent)
values ('b0000000-0000-7000-8000-000000001101', 'a0000000-0000-7000-8000-000000000001',
        '2026-04-01T09:00:00Z', 'plugin.installed', 'person',
        'a1000000-0000-7000-8000-000000000001', 'Ann Lee', 'Ann@Example.com', 'plugin',
        'walk-ocr', 'OCR', '{"version": "0.2.0", "keptData": false}', null, 0, '203.0.113.7',
        null),
       ('b0000000-0000-7000-8000-000000001102', 'a0000000-0000-7000-8000-000000000001',
        '2026-04-01T09:02:00Z', 'plugin.settings_changed', 'person',
        'a1000000-0000-7000-8000-000000000001', 'Ann Lee', 'Ann@Example.com', 'plugin',
        'walk-ocr', 'OCR',
        '{"languages": {"label": "Languages", "from": null, "to": ["eng", "deu"]}, "walkKey": {"label": "Walk key", "change": "set"}}',
        null, 0, '203.0.113.7', null),
       ('b0000000-0000-7000-8000-000000001103', 'a0000000-0000-7000-8000-000000000001',
        '2026-04-01T09:05:00Z', 'plugin.enabled', 'person',
        'a1000000-0000-7000-8000-000000000001', 'Ann Lee', 'Ann@Example.com', 'plugin',
        'walk-ocr', 'OCR', '{"version": "0.2.0", "approvedScopes": ["documents:write"]}', null,
        0, '203.0.113.7', null),
       ('b0000000-0000-7000-8000-000000001104', 'a0000000-0000-7000-8000-000000000001',
        '2026-04-01T09:10:00Z', 'plugin.enabled', 'person',
        'a1000000-0000-7000-8000-000000000001', 'Ann Lee', 'Ann@Example.com', 'plugin',
        'walk-auto-tag', 'Auto-tag by file type',
        '{"version": "1.0.0", "approvedScopes": ["documents:write", "tags:write"]}', null, 0,
        '203.0.113.7', null);
