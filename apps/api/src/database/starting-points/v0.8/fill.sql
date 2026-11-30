-- What a v0.8 install (access tokens and events) left behind on top of v0.7's, written against
-- v0.8's own tables (last migration 0048_event_subject_kinds). FROZEN: never edit this file; it
-- is the record of that version.
-- The Member made two access tokens: "Backup script" (documents:read, working until 2030), used
-- once to download the welcome letter, and "Old script", which the Owner revoked. Their tokens:
-- pst_MoKeepsThisTokenAcrossEveryStageOfTheWalk010pRXCO and
-- pst_MoRevokedThisTokenLongBeforeTheUpgrade0000215HYda.
insert into access_tokens (id, membership_id, name, scopes, token_hash, hint, created_at,
                           expires_at, last_used_at, last_used_ip, last_used_program, revoked_at,
                           revoked_by_user_id, revoked_by_name, revoked_by_role)
values ('b1000000-0000-7000-8000-000000000081', 'a2000000-0000-7000-8000-000000000002',
        'Backup script', array['documents:read'],
        '5e88b03a06f98fb91a27ed551dc3d14ee43e6a8a41378058ad9715c479f5d8cf', 'RXCO',
        '2026-01-05T09:00:00Z', '2030-01-05T09:00:00Z', '2026-01-05T09:30:00Z',
        '198.51.100.4', 'curl', null, null, null, null),
       ('b1000000-0000-7000-8000-000000000082', 'a2000000-0000-7000-8000-000000000002',
        'Old script', array['documents:read', 'documents:write'],
        '68c5eeb91e937aee98473d364ff5039dca1d595b2d91479896571f9ec64dd6e3', 'HYda',
        '2026-01-06T09:00:00Z', '2027-01-06T09:00:00Z', null, null, null,
        '2026-01-10T09:00:00Z', 'a1000000-0000-7000-8000-000000000001', 'Ann Lee', 'owner');

insert into audit_entries (id, organization_id, happened_at, activity, doer_kind, doer_user_id,
                           doer_name, doer_email, subject_kind, subject_id, subject_name,
                           details, caused_by, started_count, ip, user_agent, access_token_id,
                           access_token_name, access_token_hint)
values ('b0000000-0000-7000-8000-000000000081', 'a0000000-0000-7000-8000-000000000001',
        '2026-01-05T09:00:00Z', 'access_token.created', 'person',
        'a1000000-0000-7000-8000-000000000002', 'Mo Diaz', 'mo@example.com', 'access_token',
        'b1000000-0000-7000-8000-000000000081', 'Backup script',
        '{"person": "Mo Diaz", "userId": "a1000000-0000-7000-8000-000000000002", "hint": "RXCO", "scopes": ["documents:read"], "expiresAt": "2030-01-05T09:00:00.000Z"}',
        null, 0, '203.0.113.12', null, null, null, null),
       ('b0000000-0000-7000-8000-000000000082', 'a0000000-0000-7000-8000-000000000001',
        '2026-01-05T09:30:00Z', 'document.downloaded', 'person',
        'a1000000-0000-7000-8000-000000000002', 'Mo Diaz', 'mo@example.com', 'document',
        'a3000000-0000-7000-8000-000000000011', 'Welcome letter', '{"version": 1}', null, 0,
        '198.51.100.4', 'curl/8.5.0', 'b1000000-0000-7000-8000-000000000081', 'Backup script',
        'RXCO'),
       ('b0000000-0000-7000-8000-000000000083', 'a0000000-0000-7000-8000-000000000001',
        '2026-01-06T09:00:00Z', 'access_token.created', 'person',
        'a1000000-0000-7000-8000-000000000002', 'Mo Diaz', 'mo@example.com', 'access_token',
        'b1000000-0000-7000-8000-000000000082', 'Old script',
        '{"person": "Mo Diaz", "userId": "a1000000-0000-7000-8000-000000000002", "hint": "HYda", "scopes": ["documents:read", "documents:write"], "expiresAt": "2027-01-06T09:00:00.000Z"}',
        null, 0, '203.0.113.12', null, null, null, null),
       ('b0000000-0000-7000-8000-000000000084', 'a0000000-0000-7000-8000-000000000001',
        '2026-01-10T09:00:00Z', 'access_token.revoked', 'person',
        'a1000000-0000-7000-8000-000000000001', 'Ann Lee', 'Ann@Example.com', 'access_token',
        'b1000000-0000-7000-8000-000000000082', 'Old script',
        '{"person": "Mo Diaz", "userId": "a1000000-0000-7000-8000-000000000002", "hint": "HYda", "scopes": ["documents:read", "documents:write"], "expiresAt": "2027-01-06T09:00:00.000Z"}',
        null, 0, '203.0.113.7', null, null, null, null);
