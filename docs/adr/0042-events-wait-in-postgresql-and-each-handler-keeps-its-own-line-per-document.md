# Events wait in PostgreSQL and each handler keeps its own line per document

An event is saved in the change's own transaction (a transactional outbox), and the worker delivers it to each handler from PostgreSQL, keeping one "done" mark per event and handler there. BullMQ does not keep the line. Heavy work such as file text and thumbnails is only handed from the line to the existing BullMQ queues (job id per handler and per piece of work, so the work never repeats: per version for file text and thumbnails, see ADR 0052), and the event counts as done for that handler once the job is queued. We chose this over one BullMQ job per event (open-source BullMQ starts jobs in order but finishes and retries them out of order, and per-group order is a paid BullMQ Pro feature) and over one BullMQ job per document (awkward when that document's job is already running). Only PostgreSQL keeps order and survives a Valkey or worker restart.

## Consequences

- Order holds per document and per handler, and nowhere wider. It comes from the document's row lock: the event is inserted after the change updates the document row. Different documents and different handlers never wait on each other.
- Ids are handed out at insert, not at commit, so the worker reads "not done, by id" and never "after the last id I sent". An event that commits late is delivered late but never skipped.
- The worker finds new events through a `NOTIFY` sent on commit, which only wakes it up, with a check every 30 seconds as the backstop.
- Delivery is at least once, so every handler must be safe to run twice on the same event.
- A failing handler is tried 5 times in all, with waits doubling from 30 seconds (the same rule as the version jobs). While it waits, that document's later events wait for that handler only. After the last try the event is marked failed for that handler, with its error kept and a warning logged, and the line moves on. A stopped line would stay stuck where no one can see it, because nothing lists events.
- Several workers are safe: a worker locks the document-and-handler line it takes (`FOR UPDATE SKIP LOCKED`). Correctness matters here, not speed with many workers.
- When Valkey is down, handing work to BullMQ is just a failed try, retried by the line.
- A handler is known by a fixed name, never renamed once shipped. Its done marks are made when the worker first reads each new event, so a handler added in a later release gets only events from then on, with no replay of the past.
