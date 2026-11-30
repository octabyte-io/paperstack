-- What a v0.9 install (plugins) left behind on top of v0.8's, written against v0.9's own tables
-- (last migration 0057_plugin_job_retries) and Auto-tag's (its last plugin migration
-- 0001_file_version, in its schema plugin_walk_auto_tag; the walk installs it as walk-auto-tag).
-- FROZEN: never edit this file; it is the record of that version.
-- The Owner installed Auto-tag, saved its PDF tag as "Scan" and its secret "Walk key" (locked under
-- the test secrets key, bound to this organization, the plugin and the key; it unlocks to
-- "auto-tag walks the stages"), and turned it on. The Member then uploaded a parking permit, which
-- Auto-tag tagged "Text" (a tag it made), keeping its record.
insert into installed_plugins (id, organization_id, name, version, enabled, installed_by,
                               installed_at, switched_by, switched_at, approved_scopes,
                               approved_by, approved_at)
values ('b2000000-0000-7000-8000-000000000091', 'a0000000-0000-7000-8000-000000000001',
        'walk-auto-tag', '1.0.0', true, 'a1000000-0000-7000-8000-000000000001',
        '2026-02-01T09:00:00Z', 'a1000000-0000-7000-8000-000000000001', '2026-02-01T09:05:00Z',
        array['documents:write', 'tags:write'], 'a1000000-0000-7000-8000-000000000001',
        '2026-02-01T09:05:00Z');

insert into plugin_settings (id, installed_plugin_id, key, value)
values ('b3000000-0000-7000-8000-000000000091', 'b2000000-0000-7000-8000-000000000091', 'pdfTag',
        '"Scan"');

insert into plugin_secrets (id, installed_plugin_id, key, value, set_by, set_at)
values ('b4000000-0000-7000-8000-000000000091', 'b2000000-0000-7000-8000-000000000091', 'walkKey',
        'v1.ca778287.jUibKAcydbzrfc5K.doT6sWCj4eBKeC53WJ_5V8KTIhz4gIyRt9QdiCfHes5zSTrUCxgwjwA',
        'a1000000-0000-7000-8000-000000000001', '2026-02-01T09:02:00Z');

insert into documents (id, organization_id, title, file_name, description, folder_id, limited,
                       created_by, created_at, updated_by, updated_at)
values ('a3000000-0000-7000-8000-000000000091', 'a0000000-0000-7000-8000-000000000001',
        'Parking permit', 'parking-permit.txt', '', null, false,
        'a1000000-0000-7000-8000-000000000002', '2026-02-02T09:00:00Z',
        'a1000000-0000-7000-8000-000000000002', '2026-02-02T09:00:00Z');

insert into document_versions (id, document_id, organization_id, version_number, storage_key,
                               file_name, change_note, mime_type, size_bytes, sha256, created_by,
                               created_at)
values ('a4000000-0000-7000-8000-000000000091', 'a3000000-0000-7000-8000-000000000091',
        'a0000000-0000-7000-8000-000000000001', 1,
        'a0000000-0000-7000-8000-000000000001/a3000000-0000-7000-8000-000000000091/a4000000-0000-7000-8000-000000000091',
        'parking-permit.txt', '', 'text/plain', 46,
        '842fe7cee8dca8de7e5f235d1a5095bda8e13520cfb7a35e270c1bf48e4bbc4a',
        'a1000000-0000-7000-8000-000000000002', '2026-02-02T09:00:00Z');

insert into tags (id, organization_id, name, color, created_by, created_at, updated_at)
values ('a6000000-0000-7000-8000-000000000091', 'a0000000-0000-7000-8000-000000000001', 'Text',
        'gray', 'a1000000-0000-7000-8000-000000000001', '2026-02-02T09:00:05Z',
        '2026-02-02T09:00:05Z');

insert into document_tags (document_id, tag_id)
values ('a3000000-0000-7000-8000-000000000091', 'a6000000-0000-7000-8000-000000000091');

insert into plugin_walk_auto_tag.tagged_documents (id, organization_id, document_id, tag_name,
                                                   reason, tagged_at, version_number)
values ('b5000000-0000-7000-8000-000000000091', 'a0000000-0000-7000-8000-000000000001',
        'a3000000-0000-7000-8000-000000000091', 'Text', 'File type is Text',
        '2026-02-02T09:00:05Z', 1);

insert into audit_entries (id, organization_id, happened_at, activity, doer_kind, doer_user_id,
                           doer_name, doer_email, doer_plugin_name, doer_plugin_version,
                           subject_kind, subject_id, subject_name, details, caused_by,
                           started_count, ip, user_agent)
values ('b0000000-0000-7000-8000-000000000091', 'a0000000-0000-7000-8000-000000000001',
        '2026-02-01T09:00:00Z', 'plugin.installed', 'person',
        'a1000000-0000-7000-8000-000000000001', 'Ann Lee', 'Ann@Example.com', null, null,
        'plugin', 'walk-auto-tag', 'Auto-tag by file type',
        '{"version": "1.0.0", "keptData": false}', null, 0, '203.0.113.7', null),
       ('b0000000-0000-7000-8000-000000000092', 'a0000000-0000-7000-8000-000000000001',
        '2026-02-01T09:02:00Z', 'plugin.settings_changed', 'person',
        'a1000000-0000-7000-8000-000000000001', 'Ann Lee', 'Ann@Example.com', null, null,
        'plugin', 'walk-auto-tag', 'Auto-tag by file type',
        '{"pdfTag": {"label": "PDF tag", "from": null, "to": "Scan"}, "walkKey": {"label": "Walk key", "change": "set"}}',
        null, 0, '203.0.113.7', null),
       ('b0000000-0000-7000-8000-000000000093', 'a0000000-0000-7000-8000-000000000001',
        '2026-02-01T09:05:00Z', 'plugin.enabled', 'person',
        'a1000000-0000-7000-8000-000000000001', 'Ann Lee', 'Ann@Example.com', null, null,
        'plugin', 'walk-auto-tag', 'Auto-tag by file type',
        '{"version": "1.0.0", "approvedScopes": ["documents:write", "tags:write"]}', null, 0,
        '203.0.113.7', null),
       ('b0000000-0000-7000-8000-000000000094', 'a0000000-0000-7000-8000-000000000001',
        '2026-02-02T09:00:00Z', 'document.uploaded', 'person',
        'a1000000-0000-7000-8000-000000000002', 'Mo Diaz', 'mo@example.com', null, null,
        'document', 'a3000000-0000-7000-8000-000000000091', 'Parking permit',
        '{"folder": null}', null, 0, '198.51.100.4', null),
       ('b0000000-0000-7000-8000-000000000095', 'a0000000-0000-7000-8000-000000000001',
        '2026-02-02T09:00:05Z', 'document.tag_added', 'plugin', null, 'Auto-tag by file type',
        null, 'walk-auto-tag', '1.0.0', 'document', 'a3000000-0000-7000-8000-000000000091',
        'Parking permit', '{"tag": "Text"}', null, 0, null, null);
