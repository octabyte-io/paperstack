-- What a v0.1 install (walking skeleton) left behind, written against v0.1's own tables (last
-- migration 0003_documents). FROZEN: never edit this file; it is the record of that version.
-- Set up by the owner, who then uploaded two files. No slug, no roles but owner, no titles.
insert into organizations (id, name, created_at, updated_at)
values ('a0000000-0000-7000-8000-000000000001', 'Walk & Co',
        '2025-03-01T09:00:00Z', '2025-03-01T09:00:00Z');

-- Ann's password: "ann walks the stages".
insert into users (id, name, email, password_hash, last_signed_in_at, created_at, updated_at)
values ('a1000000-0000-7000-8000-000000000001', 'Ann Lee', 'Ann@Example.com',
        '$argon2id$v=19$m=19456,t=2,p=1$6K2Ng3NgtZ1XKDkZ5pW9Ww$bjz/0LnYxfCsYwnxxjMuwJ3cZGZ8V89bNXuNPETM23w',
        '2025-03-02T08:00:00Z', '2025-03-01T09:00:00Z', '2025-03-01T09:00:00Z');

insert into memberships (id, organization_id, user_id, role, created_at, updated_at)
values ('a2000000-0000-7000-8000-000000000001', 'a0000000-0000-7000-8000-000000000001',
        'a1000000-0000-7000-8000-000000000001', 'owner',
        '2025-03-01T09:00:00Z', '2025-03-01T09:00:00Z');

-- A session from back then: upgrading drops nothing that matters if it no longer works.
insert into sessions (id, user_id, created_at, last_seen_at, expires_at, user_agent, ip)
values ('3b1f0c7a9e2d4b6f8a0c1e3b5d7f9a2c4e6b8d0f1a3c5e7b9d2f4a6c8e0b1d3f',
        'a1000000-0000-7000-8000-000000000001', '2025-03-02T08:00:00Z',
        '2025-03-02T08:30:00Z', '2025-04-01T08:00:00Z', 'Firefox', '192.0.2.10');

insert into documents (id, organization_id, name, created_by, created_at, updated_at)
values ('a3000000-0000-7000-8000-000000000011', 'a0000000-0000-7000-8000-000000000001',
        'Welcome letter.txt', 'a1000000-0000-7000-8000-000000000001',
        '2025-03-02T08:10:00Z', '2025-03-02T08:10:00Z'),
       ('a3000000-0000-7000-8000-000000000012', 'a0000000-0000-7000-8000-000000000001',
        'Receipt.pdf', 'a1000000-0000-7000-8000-000000000001',
        '2025-03-02T08:20:00Z', '2025-03-02T08:20:00Z');

insert into document_versions (id, document_id, organization_id, version_number, storage_key,
                               mime_type, size_bytes, sha256, created_by, created_at)
values ('a4000000-0000-7000-8000-000000000011', 'a3000000-0000-7000-8000-000000000011',
        'a0000000-0000-7000-8000-000000000001', 1,
        'a0000000-0000-7000-8000-000000000001/a3000000-0000-7000-8000-000000000011/a4000000-0000-7000-8000-000000000011',
        'text/plain', 27, '191daa7336b252839ac7208974f731e2696762906a4ae7a02064272ed529324d',
        'a1000000-0000-7000-8000-000000000001', '2025-03-02T08:10:00Z'),
       ('a4000000-0000-7000-8000-000000000012', 'a3000000-0000-7000-8000-000000000012',
        'a0000000-0000-7000-8000-000000000001', 1,
        'a0000000-0000-7000-8000-000000000001/a3000000-0000-7000-8000-000000000012/a4000000-0000-7000-8000-000000000012',
        'application/pdf', 899, 'f05224de3598516bf317d4c0755bc9ea91d500c914f7fe4d3bb55ee1f232baee',
        'a1000000-0000-7000-8000-000000000001', '2025-03-02T08:20:00Z');
