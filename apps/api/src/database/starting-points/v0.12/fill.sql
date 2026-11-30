-- What a v0.12 install (the first published release, PaperStack 0.12.0: AI) left behind on top of
-- v0.11's, written against v0.12.0's own tables (last migration 0071_unfinished_upgrades),
-- Auto-tag's (0001_file_version, unchanged), OCR's (0004_missing_languages, unchanged) and AI's
-- (its last plugin migration 0008_runs_of_list_actions, in its schema plugin_walk_ai; the walk
-- installs it as walk-ai). FROZEN: never edit this file; it is the record of that version.
-- PaperStack 0.12.0 started on the database. The Owner installed AI, set it to an Ollama server of
-- her own, saved its secret "Walk key" (locked under the test secrets key; it unlocks to "ai walks
-- the stages") and turned it on. She then asked AI for suggestions on the parking permit: it
-- suggested a title, which nobody has accepted or rejected yet.
insert into paperstack_versions (version, last_started_at)
values ('0.12.0', '2026-05-01T08:00:00Z');

insert into installed_plugins (id, organization_id, name, version, enabled, installed_by,
                               installed_at, switched_by, switched_at, approved_scopes,
                               approved_by, approved_at)
values ('b2000000-0000-7000-8000-000000001201', 'a0000000-0000-7000-8000-000000000001',
        'walk-ai', '0.12.0', true, 'a1000000-0000-7000-8000-000000000001',
        '2026-05-01T09:00:00Z', 'a1000000-0000-7000-8000-000000000001', '2026-05-01T09:05:00Z',
        array['documents:write', 'tags:write'], 'a1000000-0000-7000-8000-000000000001',
        '2026-05-01T09:05:00Z');

insert into plugin_settings (id, installed_plugin_id, key, value)
values ('b3000000-0000-7000-8000-000000001201', 'b2000000-0000-7000-8000-000000001201',
        'provider', '"other"'),
       ('b3000000-0000-7000-8000-000000001202', 'b2000000-0000-7000-8000-000000001201',
        'address', '"http://ollama:11434/v1"'),
       ('b3000000-0000-7000-8000-000000001203', 'b2000000-0000-7000-8000-000000001201',
        'model', '"llama3.2"');

insert into plugin_secrets (id, installed_plugin_id, key, value, set_by, set_at)
values ('b4000000-0000-7000-8000-000000001201', 'b2000000-0000-7000-8000-000000001201', 'walkKey',
        'v1.ca778287.hTf2OgY1H0ufdOrV.DVpZY5VEsnyjZxT9BHaPySW7uqZ9wgWdgCVDxtkvE-OIfUs',
        'a1000000-0000-7000-8000-000000000001', '2026-05-01T09:02:00Z');

insert into plugin_walk_ai.ai_runs (organization_id, document_id, version_id, version_number,
                                    state, reason, tries, started_how, started_by, started_at,
                                    state_at, finished_at, newer_words, started_by_name, model,
                                    list_run_id)
values ('a0000000-0000-7000-8000-000000000001', 'a3000000-0000-7000-8000-000000000091',
        'a4000000-0000-7000-8000-000000000091', 1, 'done', null, 1, 'asked',
        'a1000000-0000-7000-8000-000000000001', '2026-05-01T09:10:00Z', '2026-05-01T09:10:05Z',
        '2026-05-01T09:10:05Z', false, 'Ann Lee', 'llama3.2', null);

insert into plugin_walk_ai.ai_suggestions (organization_id, id, document_id, version_number,
                                           version_id, kind, value, state, edited, created_at,
                                           position)
values ('a0000000-0000-7000-8000-000000000001', 'b5000000-0000-7000-8000-000000001201',
        'a3000000-0000-7000-8000-000000000091', 1, 'a4000000-0000-7000-8000-000000000091',
        'title', 'Parking permit for the office car park', 'suggested', false,
        '2026-05-01T09:10:05Z', 0);

insert into audit_entries (id, organization_id, happened_at, activity, doer_kind, doer_user_id,
                           doer_name, doer_email, subject_kind, subject_id, subject_name,
                           details, caused_by, started_count, ip, user_agent)
values ('b0000000-0000-7000-8000-000000001201', 'a0000000-0000-7000-8000-000000000001',
        '2026-05-01T09:00:00Z', 'plugin.installed', 'person',
        'a1000000-0000-7000-8000-000000000001', 'Ann Lee', 'Ann@Example.com', 'plugin',
        'walk-ai', 'AI', '{"version": "0.12.0", "keptData": false}', null, 0, '203.0.113.7',
        null),
       ('b0000000-0000-7000-8000-000000001202', 'a0000000-0000-7000-8000-000000000001',
        '2026-05-01T09:02:00Z', 'plugin.settings_changed', 'person',
        'a1000000-0000-7000-8000-000000000001', 'Ann Lee', 'Ann@Example.com', 'plugin',
        'walk-ai', 'AI',
        '{"provider": {"label": "Provider", "from": null, "to": "other"}, "address": {"label": "Server address", "from": null, "to": "http://ollama:11434/v1"}, "model": {"label": "Model", "from": null, "to": "llama3.2"}, "walkKey": {"label": "Walk key", "change": "set"}}',
        null, 0, '203.0.113.7', null),
       ('b0000000-0000-7000-8000-000000001203', 'a0000000-0000-7000-8000-000000000001',
        '2026-05-01T09:05:00Z', 'plugin.enabled', 'person',
        'a1000000-0000-7000-8000-000000000001', 'Ann Lee', 'Ann@Example.com', 'plugin',
        'walk-ai', 'AI',
        '{"version": "0.12.0", "approvedScopes": ["documents:write", "tags:write"]}', null, 0,
        '203.0.113.7', null);
