# Audit entries are kept forever unless the install says otherwise, and database triggers guard them

Audit entries are kept forever by default. The only way to shorten that is one install setting, `AUDIT_LOG_KEEP_DAYS` (empty means forever), set by whoever runs the server; there is no setting in the organization's Settings, because a log its own readers can shorten protects little. When the setting is filled in, a once-a-day sweep inside the api (built like the trash and session sweeps) deletes older entries in batches of 10,000 and writes how many it removed to the server log, not to the audit log.

The database itself refuses every UPDATE, DELETE and TRUNCATE on audit entries through triggers written by hand in the migration. Only the cleanup sweep gets through, by turning on a transaction-local setting before it deletes. Entries keep the id of what they describe as plain text, not as a database link, so a document deleted for good, or a removed folder or tag, leaves its entries in place with the name it had.

## Considered Options

- **A fixed default such as one year**: smaller tables, but an entry once deleted can't come back, and every open-source document app we compared keeps entries forever.
- **An owner setting in the organization's Settings**: easy to change, but an owner could shorten the log to hide their own changes.
- **A repeating job in the worker queue**: depends on Valkey being up, and adds a second pattern next to the existing daily sweeps.
- **A separate database user with only SELECT and INSERT**: would also stop the database owner's code, but every self-hoster would have to set up a second user, in compose and in tests too. `REVOKE` alone does nothing, since the api connects as the owner.
- **Entries linked by a hash chain**: shows tampering in theory, but it forces writes to one organization to happen one at a time, breaks whenever old entries are cleaned up, and anyone with database access can rewrite it.

## Consequences

- The triggers stop bugs and stray scripts, not a determined database admin, who can switch them off.
- Every test database gets the triggers, because it is copied from the migrated template (see the ADR on api tests sharing one Postgres).
- Removing a whole organization doesn't exist yet. When Cloud adds it, that removal must also remove the organization's audit entries through the same cleanup setting; the link from an entry to its organization never deletes entries on its own.
