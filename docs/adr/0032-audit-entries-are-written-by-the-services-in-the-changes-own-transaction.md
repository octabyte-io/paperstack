# Audit entries are written by the services, in the change's own transaction, and every changing endpoint says what it records

Each service writes its own audit entries by calling one shared recorder inside the database transaction that makes the change, so the change and its entries are saved together or not at all. Changes that are a single write today get a transaction around them. The recorder takes several entries at once, so bulk work (deleting a folder, emptying the trash) saves them in one go. The same recorder is used by the trash clean-up (as System), the `paperstack-admin` command, and later the folder and document access changes. The worker writes no entries.

If an entry can't be saved, the request fails (500), even when nothing else would roll back: a download saves its entry before the file starts streaming, and a failed sign-in that can't be recorded answers 500 instead of the usual refusal. The rule is "no entry, nothing happens".

Who is calling, which services already receive, also carries the request's IP address and device. Services that only took the organization id now take the caller. Endpoints with nobody signed in pass the IP address and device directly. There is no hidden per-request store.

Every endpoint that changes something (POST, PATCH, PUT, DELETE), and every download, carries a label naming the activities it records, or a "records nothing" label. Like the role check (see the ADR on our own role guard), the api refuses to start, naming each one, if such an endpoint has no label. The label only reminds; tests check that the entries are actually written.

## Considered Options

- **Send entries to the worker through the queue after the change**: keeps requests a little faster, but an entry is lost whenever Valkey is down, and a change could exist with no entry. Writing in the transaction costs about 27 µs per entry.
- **A wrapper around endpoints that records after each request**: no calls in the services, but it sees only the request and answer, not each document a bulk change touched or the names as they were, and it runs outside the transaction.
- **Log the failure and let the request through when the entry can't be saved**: fewer failed requests, but the log would silently miss things, and a database that can't save an entry is broken for everything else anyway.

## Consequences

- Every service that changes something gains an audit call and, where it had none, a transaction.
- A new changing endpoint can't ship without deciding what it records.
- Events are saved by this same recorder, one per entry at most (see the ADR on each audit entry sending one event).
