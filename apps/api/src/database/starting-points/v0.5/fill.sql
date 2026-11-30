-- What a v0.5 install (versions and previews) left behind on top of v0.4's, written against
-- v0.5's own tables (last migration 0034_version_restored_from). FROZEN: never edit this file; it
-- is the record of that version.
-- The Member uploaded a floor plan, added a second version with a Change note, then restored the
-- first. The worker made thumbnails of versions 1 and 3; making version 2's failed.
insert into documents (id, organization_id, title, file_name, description, folder_id, created_by,
                       created_at, updated_by, updated_at)
values ('a3000000-0000-7000-8000-000000000051', 'a0000000-0000-7000-8000-000000000001',
        'Floor plan', 'floor-plan.png', '', null, 'a1000000-0000-7000-8000-000000000002',
        '2025-10-01T10:00:00Z', 'a1000000-0000-7000-8000-000000000002', '2025-10-03T10:00:00Z');

insert into document_versions (id, document_id, organization_id, version_number, storage_key,
                               file_name, change_note, mime_type, size_bytes, sha256,
                               thumbnail_key, thumbnail_failed_at, restored_from, created_by,
                               created_at)
values ('a4000000-0000-7000-8000-000000000051', 'a3000000-0000-7000-8000-000000000051',
        'a0000000-0000-7000-8000-000000000001', 1,
        'a0000000-0000-7000-8000-000000000001/a3000000-0000-7000-8000-000000000051/a4000000-0000-7000-8000-000000000051',
        'floor-plan.png', '', 'image/png', 203,
        '9a502895f071271b4975b4a75eabc5ccc609ec65789c81235e273590407f214d',
        'a0000000-0000-7000-8000-000000000001/a3000000-0000-7000-8000-000000000051/a4000000-0000-7000-8000-000000000051-thumbnail',
        null, null, 'a1000000-0000-7000-8000-000000000002', '2025-10-01T10:00:00Z'),
       ('a4000000-0000-7000-8000-000000000052', 'a3000000-0000-7000-8000-000000000051',
        'a0000000-0000-7000-8000-000000000001', 2,
        'a0000000-0000-7000-8000-000000000001/a3000000-0000-7000-8000-000000000051/a4000000-0000-7000-8000-000000000052',
        'floor-plan-v2.png', 'Moved the desks', 'image/png', 204,
        'fd692534240c7928dcddca32abeabfa330015acf536e97a38f739d9d89266317',
        null, '2025-10-02T10:01:00Z', null, 'a1000000-0000-7000-8000-000000000002',
        '2025-10-02T10:00:00Z'),
       ('a4000000-0000-7000-8000-000000000053', 'a3000000-0000-7000-8000-000000000051',
        'a0000000-0000-7000-8000-000000000001', 3,
        'a0000000-0000-7000-8000-000000000001/a3000000-0000-7000-8000-000000000051/a4000000-0000-7000-8000-000000000053',
        'floor-plan.png', '', 'image/png', 203,
        '9a502895f071271b4975b4a75eabc5ccc609ec65789c81235e273590407f214d',
        'a0000000-0000-7000-8000-000000000001/a3000000-0000-7000-8000-000000000051/a4000000-0000-7000-8000-000000000053-thumbnail',
        null, 1, 'a1000000-0000-7000-8000-000000000002', '2025-10-03T10:00:00Z');
