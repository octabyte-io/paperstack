# Handlers are listed by hand in the worker and want exact event names

A handler is a small class with three parts: its fixed name, the exact event names it wants, and a `handle(event, context)` method. It lives next to its feature (the thumbnail handler with thumbnails, the search text handler with file texts), and every handler is listed by hand in one list in the worker's module. The worker reads that list once at start-up and makes done marks only for handlers that list an event's name. We chose this over tagging methods with an `@OnEvent(...)` decorator and searching the app for them at start-up: one hand-kept list shows every handler at a glance, and nothing is found by hidden scanning.

## Consequences

- A handler wants exact event names, checked against the known names when the code is built. There are no patterns (`document.*`) and no "everything", so an event name added later never lands on an old handler unasked.
- A handler is given the stored event, already checked against the shape for its name and version, and a context object that is empty for now (kept so later needs, and v0.9 plugins, fit without changing the call). Heavy work goes on the handler's own BullMQ queue, injected the usual NestJS way. The handler picks the job id itself: whatever id keeps the same work from being queued twice. For `thumbnail` and `search-text` that is the version (`thumbnail-<versionId>`, `text-<versionId>`), so a second delivery of the event and the catch-up never queue the same version twice.
- Finishing means done for that handler; throwing is one failed try under the delivery rules (ADR 0042). There is no "give up now" error yet; a handler with nothing to do simply finishes.
- Each try has a fixed 30-second limit. A try that runs longer is a failed try, so a stuck handler cannot hold a document's line where no one can see it.
- The worker refuses to start if two handlers share a name, a name breaks the naming rule, or a handler wants an unknown event name. Handlers run only in the worker, never in the api. A handler removed from the code is never delivered to again and causes no error: see the amendment below.
- Built-in handler names use only lowercase letters and dashes (`thumbnail`, `search-text`). Names of the form `plugin:<plugin-name>` are kept free for v0.9, whose plugin handlers join the same start-up list in the same shape, so the delivery code does not change; a plugin enabled later gets only new events, like any new handler.
- v0.8 has exactly two handlers, `search-text` and `thumbnail`. There is no `audit` handler: audit entries are saved together with their events, so the audit log has nothing to react to.

## Amendment: a removed handler's open marks are dropped

At start-up, before it reads anything, the worker closes every not-done done mark (waiting or trying again) whose handler is not in its list: the mark becomes `dropped`, and an event left with nothing to do is finished, so its 30-day keep starts and the sweep deletes it like any other (ADR 0049). The worker writes one warning with how many marks it dropped and for which handlers. A dropped mark counts for nothing in the event's status: an event whose other handlers are all done reads as delivered, and one whose every handler was removed reads as nobody listens. The audit entry's event panel shows the handler as "Removed from PaperStack". Putting the handler back later never revives a dropped mark; it gets only new events, like any new handler.

We chose this over leaving the marks open forever: those events would never finish, so the sweep would keep them, and their audit entries would show "Waiting" or "Trying again" for work nothing will ever do. During an upgrade, an older worker still running the handler finishes any try it holds first (the drop waits for that mark's lock), and once the newer worker has started it finds none of that handler's marks left to do.

## Considered Options

- **Decorators found by scanning the app at start-up**: less to write per handler, but no single place says which handlers exist, and a forgotten import silently drops one.
- **Name patterns or "all events"**: handy for a future webhook, but a new event would quietly reach handlers never written for it.
- **One job id rule for every handler (`<handler>-<eventId>`)**: simple, but two events or the catch-up for the same version would still queue the work twice; only the handler knows what makes its work the same.
- **The line building and queueing the BullMQ job itself**: the line would have to know every queue and every handler's job id rule.
