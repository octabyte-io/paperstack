-- What a v0.2 install (team and accounts) left behind on top of v0.1's, written against v0.2's
-- own tables (last migration 0014_organization_logo). FROZEN: never edit this file; it is the
-- record of that version.
-- The owner gave the organization a slug and a logo, verified her email and brought in a team:
-- an Admin, a Member, a Viewer and a Member deactivated since. The Member uploaded a file.
update organizations
set slug = 'walk-and-co', logo_id = 'a9000000-0000-7000-8000-000000000021',
    updated_at = '2025-05-01T09:00:00Z'
where id = 'a0000000-0000-7000-8000-000000000001';

update users set verified_at = '2025-05-01T08:00:00Z'
where id = 'a1000000-0000-7000-8000-000000000001';

-- Passwords: "al walks the stages", "mo walks the stages", "vi walks the stages",
-- "di walks the stages".
insert into users (id, name, email, password_hash, verified_at, created_at, updated_at)
values ('a1000000-0000-7000-8000-000000000005', 'Al Ortiz', 'al@example.com',
        '$argon2id$v=19$m=19456,t=2,p=1$0xWSJ2hHQ6apwDHOQNkA5Q$X4M0ao2zFnbcrfbO+TRc5p/vh2FIrrG0IsxrcNDqMIg',
        '2025-05-02T09:00:00Z', '2025-05-02T09:00:00Z', '2025-05-02T09:00:00Z'),
       ('a1000000-0000-7000-8000-000000000002', 'Mo Diaz', 'mo@example.com',
        '$argon2id$v=19$m=19456,t=2,p=1$EJDC5AeIsZv1M2EZTXhWhw$9WER7bYfRig49J/G4AEuG942klknLei00LVjn+ZKk30',
        '2025-05-02T09:10:00Z', '2025-05-02T09:10:00Z', '2025-05-02T09:10:00Z'),
       ('a1000000-0000-7000-8000-000000000003', 'Vi Park', 'vi@example.com',
        '$argon2id$v=19$m=19456,t=2,p=1$bhDGDePRmA9M/JkDe2hJ4w$Sa4C2m0djNuMbfhDOs1KaZBC2te6emgjdX3XzVkyTms',
        '2025-05-02T09:20:00Z', '2025-05-02T09:20:00Z', '2025-05-02T09:20:00Z'),
       ('a1000000-0000-7000-8000-000000000004', 'Di Brook', 'di@example.com',
        '$argon2id$v=19$m=19456,t=2,p=1$jSHi0e8FPBsrUj36plyjBg$PPP1HxZYifQ7pantTH0Rnj4Hk2pkVIdiwrGtqMXWfjs',
        '2025-05-02T09:30:00Z', '2025-05-02T09:30:00Z', '2025-05-02T09:30:00Z');

insert into memberships (id, organization_id, user_id, role, deactivated_at, created_at,
                         updated_at)
values ('a2000000-0000-7000-8000-000000000005', 'a0000000-0000-7000-8000-000000000001',
        'a1000000-0000-7000-8000-000000000005', 'admin', null,
        '2025-05-02T09:00:00Z', '2025-05-02T09:00:00Z'),
       ('a2000000-0000-7000-8000-000000000002', 'a0000000-0000-7000-8000-000000000001',
        'a1000000-0000-7000-8000-000000000002', 'member', null,
        '2025-05-02T09:10:00Z', '2025-05-02T09:10:00Z'),
       ('a2000000-0000-7000-8000-000000000003', 'a0000000-0000-7000-8000-000000000001',
        'a1000000-0000-7000-8000-000000000003', 'viewer', null,
        '2025-05-02T09:20:00Z', '2025-05-02T09:20:00Z'),
       ('a2000000-0000-7000-8000-000000000004', 'a0000000-0000-7000-8000-000000000001',
        'a1000000-0000-7000-8000-000000000004', 'member', '2025-05-20T10:00:00Z',
        '2025-05-02T09:30:00Z', '2025-05-20T10:00:00Z');

insert into documents (id, organization_id, name, created_by, created_at, updated_at)
values ('a3000000-0000-7000-8000-000000000021', 'a0000000-0000-7000-8000-000000000001',
        'Meeting notes.txt', 'a1000000-0000-7000-8000-000000000002',
        '2025-05-03T10:00:00Z', '2025-05-03T10:00:00Z');

insert into document_versions (id, document_id, organization_id, version_number, storage_key,
                               mime_type, size_bytes, sha256, created_by, created_at)
values ('a4000000-0000-7000-8000-000000000021', 'a3000000-0000-7000-8000-000000000021',
        'a0000000-0000-7000-8000-000000000001', 1,
        'a0000000-0000-7000-8000-000000000001/a3000000-0000-7000-8000-000000000021/a4000000-0000-7000-8000-000000000021',
        'text/plain', 35, 'fb75131d5ebd1f6dcf38a0f03410f8a81e433d5a4d7949b4f62023e0bb3edfa2',
        'a1000000-0000-7000-8000-000000000002', '2025-05-03T10:00:00Z');
