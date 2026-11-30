-- What a v0.6 install (search) left behind on top of v0.5's, written against v0.6's own tables
-- (last migration 0037_file_texts). FROZEN: never edit this file; it is the record of that
-- version.
-- The Admin uploaded a budget plan. The worker read the file text of it and of the receipt, and
-- failed to read any from the chair photo.
insert into documents (id, organization_id, title, file_name, description, folder_id, created_by,
                       created_at, updated_by, updated_at)
values ('a3000000-0000-7000-8000-000000000061', 'a0000000-0000-7000-8000-000000000001',
        'Budget plan', 'budget-2026.txt', '', 'a5000000-0000-7000-8000-000000000031',
        'a1000000-0000-7000-8000-000000000005', '2025-11-01T10:00:00Z',
        'a1000000-0000-7000-8000-000000000005', '2025-11-01T10:00:00Z');

insert into document_versions (id, document_id, organization_id, version_number, storage_key,
                               file_name, change_note, mime_type, size_bytes, sha256, created_by,
                               created_at)
values ('a4000000-0000-7000-8000-000000000061', 'a3000000-0000-7000-8000-000000000061',
        'a0000000-0000-7000-8000-000000000001', 1,
        'a0000000-0000-7000-8000-000000000001/a3000000-0000-7000-8000-000000000061/a4000000-0000-7000-8000-000000000061',
        'budget-2026.txt', '', 'text/plain', 73,
        'a4ba7baca4c20a29049a704bf0ee67e8a1bff7609294f9d29aa7891f6c85f751',
        'a1000000-0000-7000-8000-000000000005', '2025-11-01T10:00:00Z');

insert into document_version_texts (version_id, source, organization_id, config, body, tsv,
                                    failed_at, created_at)
values ('a4000000-0000-7000-8000-000000000061', 'file', 'a0000000-0000-7000-8000-000000000001',
        'public.search_words',
        E'Budget plan for 2026\n\nNew desks: 4,000\nCoffee machine for the café: 650',
        to_tsvector('public.search_words',
                    E'Budget plan for 2026\n\nNew desks: 4,000\nCoffee machine for the café: 650'),
        null, '2025-11-01T10:01:00Z'),
       ('a4000000-0000-7000-8000-000000000012', 'file', 'a0000000-0000-7000-8000-000000000001',
        'public.search_words', E'Quarterly report for the year 2026\n\nSigned by the harbourmaster',
        to_tsvector('public.search_words',
                    E'Quarterly report for the year 2026\n\nSigned by the harbourmaster'),
        null, '2025-11-01T10:02:00Z'),
       ('a4000000-0000-7000-8000-000000000031', 'file', 'a0000000-0000-7000-8000-000000000001',
        'public.search_words', '', null, '2025-11-01T10:03:00Z', '2025-11-01T10:03:00Z');
