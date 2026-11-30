-- What a v0.10 install left behind on top of v0.9's, written against v0.10's own tables (last
-- migration 0061_audit_through_plugin) and Auto-tag's (0001_file_version, unchanged since v0.9).
-- FROZEN: never edit this file; it is the record of that version.
-- The Owner changed Auto-tag's PDF tag from "Scan" to "Scans", and the Admin turned it off.
update plugin_settings set value = '"Scans"'
where id = 'b3000000-0000-7000-8000-000000000091';

update installed_plugins
set enabled = false, switched_by = 'a1000000-0000-7000-8000-000000000005',
    switched_at = '2026-03-01T10:00:00Z'
where id = 'b2000000-0000-7000-8000-000000000091';

insert into audit_entries (id, organization_id, happened_at, activity, doer_kind, doer_user_id,
                           doer_name, doer_email, subject_kind, subject_id, subject_name,
                           details, caused_by, started_count, ip, user_agent)
values ('b0000000-0000-7000-8000-000000001001', 'a0000000-0000-7000-8000-000000000001',
        '2026-03-01T09:00:00Z', 'plugin.settings_changed', 'person',
        'a1000000-0000-7000-8000-000000000001', 'Ann Lee', 'Ann@Example.com', 'plugin',
        'walk-auto-tag', 'Auto-tag by file type',
        '{"pdfTag": {"label": "PDF tag", "from": "Scan", "to": "Scans"}}', null, 0,
        '203.0.113.7', null),
       ('b0000000-0000-7000-8000-000000001002', 'a0000000-0000-7000-8000-000000000001',
        '2026-03-01T10:00:00Z', 'plugin.disabled', 'person',
        'a1000000-0000-7000-8000-000000000005', 'Al Ortiz', 'al@example.com', 'plugin',
        'walk-auto-tag', 'Auto-tag by file type', '{"version": "1.0.0", "cleanUpFailed": false}',
        null, 0, '203.0.113.9', null);
