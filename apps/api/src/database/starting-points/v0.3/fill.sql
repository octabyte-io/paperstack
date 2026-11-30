-- What a v0.3 install (organizing documents) left behind on top of v0.2's, written against
-- v0.3's own tables (last migration 0018_folders). FROZEN: never edit this file; it is the record
-- of that version.
-- The Admin made folders Finance > 2026 and two tags, and uploaded a photo there with a title,
-- a description and both tags. The Member uploaded a draft and moved it to the trash.
insert into folders (id, organization_id, parent_id, name, created_by, created_at, updated_at)
values ('a5000000-0000-7000-8000-000000000031', 'a0000000-0000-7000-8000-000000000001', null,
        'Finance', 'a1000000-0000-7000-8000-000000000005',
        '2025-07-01T09:00:00Z', '2025-07-01T09:00:00Z'),
       ('a5000000-0000-7000-8000-000000000032', 'a0000000-0000-7000-8000-000000000001',
        'a5000000-0000-7000-8000-000000000031', '2026', 'a1000000-0000-7000-8000-000000000005',
        '2025-07-01T09:05:00Z', '2025-07-01T09:05:00Z');

insert into tags (id, organization_id, name, color, created_by, created_at, updated_at)
values ('a6000000-0000-7000-8000-000000000031', 'a0000000-0000-7000-8000-000000000001',
        'Urgent', 'red', 'a1000000-0000-7000-8000-000000000005',
        '2025-07-01T09:10:00Z', '2025-07-01T09:10:00Z'),
       ('a6000000-0000-7000-8000-000000000032', 'a0000000-0000-7000-8000-000000000001',
        'Paid', 'green', 'a1000000-0000-7000-8000-000000000005',
        '2025-07-01T09:11:00Z', '2025-07-01T09:11:00Z');

insert into documents (id, organization_id, title, file_name, description, folder_id, created_by,
                       created_at, updated_by, updated_at, deleted_at, deleted_by)
values ('a3000000-0000-7000-8000-000000000031', 'a0000000-0000-7000-8000-000000000001',
        'Chair photo', 'IMG_0042.png', 'The chairs we bought for the office.',
        'a5000000-0000-7000-8000-000000000032', 'a1000000-0000-7000-8000-000000000005',
        '2025-07-02T10:00:00Z', 'a1000000-0000-7000-8000-000000000005',
        '2025-07-02T10:05:00Z', null, null),
       ('a3000000-0000-7000-8000-000000000032', 'a0000000-0000-7000-8000-000000000001',
        'Old draft', 'draft.txt', '', null, 'a1000000-0000-7000-8000-000000000002',
        '2025-07-03T10:00:00Z', 'a1000000-0000-7000-8000-000000000002',
        '2025-07-03T10:00:00Z', '2025-07-04T10:00:00Z', 'a1000000-0000-7000-8000-000000000002');

insert into document_versions (id, document_id, organization_id, version_number, storage_key,
                               mime_type, size_bytes, sha256, created_by, created_at)
values ('a4000000-0000-7000-8000-000000000031', 'a3000000-0000-7000-8000-000000000031',
        'a0000000-0000-7000-8000-000000000001', 1,
        'a0000000-0000-7000-8000-000000000001/a3000000-0000-7000-8000-000000000031/a4000000-0000-7000-8000-000000000031',
        'image/png', 95, 'dd915b90373761e223a1c7dc5b1c2903e06c5012f1dc67abaf2d35f879d9a379',
        'a1000000-0000-7000-8000-000000000005', '2025-07-02T10:00:00Z'),
       ('a4000000-0000-7000-8000-000000000032', 'a3000000-0000-7000-8000-000000000032',
        'a0000000-0000-7000-8000-000000000001', 1,
        'a0000000-0000-7000-8000-000000000001/a3000000-0000-7000-8000-000000000032/a4000000-0000-7000-8000-000000000032',
        'text/plain', 27, '760d37cc58f50c3dd56f0b6f656c0d3b469b7ce3c888d3d9669ab4ca45903542',
        'a1000000-0000-7000-8000-000000000002', '2025-07-03T10:00:00Z');

insert into document_tags (document_id, tag_id)
values ('a3000000-0000-7000-8000-000000000031', 'a6000000-0000-7000-8000-000000000031'),
       ('a3000000-0000-7000-8000-000000000031', 'a6000000-0000-7000-8000-000000000032');
