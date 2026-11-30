-- What a v0.7 install (access and the audit log) left behind on top of v0.6's, written against
-- v0.7's own tables (last migration 0043_document_access). FROZEN: never edit this file; it is the
-- record of that version.
-- The Owner signed in and lowered the default level to Edit. The Admin made an HR folder limited
-- to the Member (Upload) with the payroll in it, an Archive folder naming the Member and the
-- Viewer at View with an old plan in it, and a contract at the top limited to the Viewer (View).
-- The audit log holds what they did.
update organizations set default_level = 'edit', updated_at = '2025-12-01T09:05:00Z'
where id = 'a0000000-0000-7000-8000-000000000001';

insert into folders (id, organization_id, parent_id, name, limited, created_by, created_at,
                     updated_at)
values ('a5000000-0000-7000-8000-000000000071', 'a0000000-0000-7000-8000-000000000001', null,
        'HR', true, 'a1000000-0000-7000-8000-000000000005',
        '2025-12-01T10:00:00Z', '2025-12-01T10:01:00Z'),
       ('a5000000-0000-7000-8000-000000000072', 'a0000000-0000-7000-8000-000000000001', null,
        'Archive', false, 'a1000000-0000-7000-8000-000000000005',
        '2025-12-01T10:10:00Z', '2025-12-01T10:10:00Z');

insert into folder_people (folder_id, membership_id, level, created_at)
values ('a5000000-0000-7000-8000-000000000071', 'a2000000-0000-7000-8000-000000000002', 'upload',
        '2025-12-01T10:02:00Z'),
       ('a5000000-0000-7000-8000-000000000072', 'a2000000-0000-7000-8000-000000000002', 'view',
        '2025-12-01T10:11:00Z'),
       ('a5000000-0000-7000-8000-000000000072', 'a2000000-0000-7000-8000-000000000003', 'view',
        '2025-12-01T10:11:00Z');

insert into documents (id, organization_id, title, file_name, description, folder_id, limited,
                       created_by, created_at, updated_by, updated_at)
values ('a3000000-0000-7000-8000-000000000071', 'a0000000-0000-7000-8000-000000000001',
        'Payroll', 'payroll-march.txt', '', 'a5000000-0000-7000-8000-000000000071', false,
        'a1000000-0000-7000-8000-000000000005', '2025-12-01T10:03:00Z',
        'a1000000-0000-7000-8000-000000000005', '2025-12-01T10:03:00Z'),
       ('a3000000-0000-7000-8000-000000000072', 'a0000000-0000-7000-8000-000000000001',
        'Contract', 'contract.txt', '', null, true,
        'a1000000-0000-7000-8000-000000000005', '2025-12-01T10:20:00Z',
        'a1000000-0000-7000-8000-000000000005', '2025-12-01T10:21:00Z'),
       ('a3000000-0000-7000-8000-000000000073', 'a0000000-0000-7000-8000-000000000001',
        'Old plan', 'old-plan.txt', '', 'a5000000-0000-7000-8000-000000000072', false,
        'a1000000-0000-7000-8000-000000000005', '2025-12-01T10:12:00Z',
        'a1000000-0000-7000-8000-000000000005', '2025-12-01T10:12:00Z');

insert into document_versions (id, document_id, organization_id, version_number, storage_key,
                               file_name, change_note, mime_type, size_bytes, sha256, created_by,
                               created_at)
values ('a4000000-0000-7000-8000-000000000071', 'a3000000-0000-7000-8000-000000000071',
        'a0000000-0000-7000-8000-000000000001', 1,
        'a0000000-0000-7000-8000-000000000001/a3000000-0000-7000-8000-000000000071/a4000000-0000-7000-8000-000000000071',
        'payroll-march.txt', '', 'text/plain', 23,
        '34474e5717af926daf0c5b7268a15cf437c9dea3acd21a571e0768ee1da4bcec',
        'a1000000-0000-7000-8000-000000000005', '2025-12-01T10:03:00Z'),
       ('a4000000-0000-7000-8000-000000000072', 'a3000000-0000-7000-8000-000000000072',
        'a0000000-0000-7000-8000-000000000001', 1,
        'a0000000-0000-7000-8000-000000000001/a3000000-0000-7000-8000-000000000072/a4000000-0000-7000-8000-000000000072',
        'contract.txt', '', 'text/plain', 36,
        'b9da96d778c95bf51b0e9b41d54b4836297eb34d21de2b46e719135e8de78bbf',
        'a1000000-0000-7000-8000-000000000005', '2025-12-01T10:20:00Z'),
       ('a4000000-0000-7000-8000-000000000073', 'a3000000-0000-7000-8000-000000000073',
        'a0000000-0000-7000-8000-000000000001', 1,
        'a0000000-0000-7000-8000-000000000001/a3000000-0000-7000-8000-000000000073/a4000000-0000-7000-8000-000000000073',
        'old-plan.txt', '', 'text/plain', 39,
        'e0e884efb18a050255ae81b614fefaf39e78686b7ae859682d0f3e5d3db47bf9',
        'a1000000-0000-7000-8000-000000000005', '2025-12-01T10:12:00Z');

insert into document_people (document_id, membership_id, level, created_at)
values ('a3000000-0000-7000-8000-000000000072', 'a2000000-0000-7000-8000-000000000003', 'view',
        '2025-12-01T10:21:00Z');

insert into audit_entries (id, organization_id, happened_at, activity, doer_kind, doer_user_id,
                           doer_name, doer_email, subject_kind, subject_id, subject_name,
                           details, caused_by, started_count, ip, user_agent)
values ('b0000000-0000-7000-8000-000000000071', 'a0000000-0000-7000-8000-000000000001',
        '2025-12-01T09:00:00Z', 'user.signed_in', 'person',
        'a1000000-0000-7000-8000-000000000001', 'Ann Lee', 'Ann@Example.com', 'person',
        'a1000000-0000-7000-8000-000000000001', 'Ann Lee', '{}', null, 0, '203.0.113.7',
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0'),
       ('b0000000-0000-7000-8000-000000000072', 'a0000000-0000-7000-8000-000000000001',
        '2025-12-01T09:05:00Z', 'organization.default_level_changed', 'person',
        'a1000000-0000-7000-8000-000000000001', 'Ann Lee', 'Ann@Example.com', 'organization',
        'a0000000-0000-7000-8000-000000000001', 'Walk & Co',
        '{"level": {"from": "delete", "to": "edit"}}', null, 0, '203.0.113.7',
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0'),
       ('b0000000-0000-7000-8000-000000000073', 'a0000000-0000-7000-8000-000000000001',
        '2025-12-01T10:00:00Z', 'folder.created', 'person',
        'a1000000-0000-7000-8000-000000000005', 'Al Ortiz', 'al@example.com', 'folder',
        'a5000000-0000-7000-8000-000000000071', 'HR', '{"folder": null}', null, 0,
        '203.0.113.9', null),
       ('b0000000-0000-7000-8000-000000000074', 'a0000000-0000-7000-8000-000000000001',
        '2025-12-01T10:01:00Z', 'folder.limited', 'person',
        'a1000000-0000-7000-8000-000000000005', 'Al Ortiz', 'al@example.com', 'folder',
        'a5000000-0000-7000-8000-000000000071', 'HR', '{}', null, 0, '203.0.113.9', null),
       ('b0000000-0000-7000-8000-000000000075', 'a0000000-0000-7000-8000-000000000001',
        '2025-12-01T10:02:00Z', 'folder.person_added', 'person',
        'a1000000-0000-7000-8000-000000000005', 'Al Ortiz', 'al@example.com', 'folder',
        'a5000000-0000-7000-8000-000000000071', 'HR',
        '{"person": "Mo Diaz", "level": "upload"}', null, 0, '203.0.113.9', null),
       ('b0000000-0000-7000-8000-000000000076', 'a0000000-0000-7000-8000-000000000001',
        '2025-12-01T10:03:00Z', 'document.uploaded', 'person',
        'a1000000-0000-7000-8000-000000000005', 'Al Ortiz', 'al@example.com', 'document',
        'a3000000-0000-7000-8000-000000000071', 'Payroll', '{"folder": "HR"}', null, 0,
        '203.0.113.9', null),
       ('b0000000-0000-7000-8000-000000000077', 'a0000000-0000-7000-8000-000000000001',
        '2025-12-01T10:21:00Z', 'document.access_limited', 'person',
        'a1000000-0000-7000-8000-000000000005', 'Al Ortiz', 'al@example.com', 'document',
        'a3000000-0000-7000-8000-000000000072', 'Contract', '{"people": []}', null, 1,
        '203.0.113.9', null),
       ('b0000000-0000-7000-8000-000000000078', 'a0000000-0000-7000-8000-000000000001',
        '2025-12-01T10:21:00Z', 'document.person_added', 'person',
        'a1000000-0000-7000-8000-000000000005', 'Al Ortiz', 'al@example.com', 'document',
        'a3000000-0000-7000-8000-000000000072', 'Contract',
        '{"person": "Vi Park", "level": "view"}', 'b0000000-0000-7000-8000-000000000077', 0,
        '203.0.113.9', null);
