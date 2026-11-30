# A plugin's event handler gets the published event and a signed-in client, and may give up

A plugin's event handler (`events` in `definePlugin`, see "One public plugin SDK, and the plugin runtime stays inside the api") is called as `(event, ctx)`.

- **The event** is exactly the published event, nothing added: the same JSON the event catalogue describes (`id`, `name`, `version`, `happenedAt`, `organizationId`, `doer`, `subject`, `auditEntryId`, `data`), dates as text. Its type is the api-client's `PaperStackEvent` for the handler's event name, as a union of every version of that name, because a plugin gets each event in the version it was saved in. Facts about the delivery never go on the event.
- **`ctx.api`** is the api-client's ordinary `PaperStack` client (resource methods, `paginate`, and `request(route, ...)` as the lower-level way in), already pointed at the api's private address and carrying the plugin token. The worker swaps in a fresh token before the old one runs out, so the api-client accepts a token that can change. Calls through `ctx.api` stop when `ctx.signal` fires, unless a call passes its own signal. There is no second, lower-level client.
- **Nothing else** is added for handlers: the context is the one every hook gets (`ctx.plugin`, `ctx.organization`, `ctx.log`, `ctx.signal`) plus `ctx.api`. No try number and no "triggered by" (the event's `doer` says who acted); `event.id` is the key for spotting an event seen twice.

How the handler ends tells the worker what to do:

- **Done**: it finishes normally; anything it returns is ignored.
- **Try again**: it throws any error, an error from `ctx.api` included. The usual rules apply: 5 tries in all, waits doubling from 30 seconds.
- **Give up**: it throws the SDK's `GiveUp` error with a reason. The event is failed for that plugin at once, with no more tries, and the reason is written to the worker's log and shown in the audit entry's event panel. This adds the "give up now" that "Handlers are listed by hand in the worker and want exact event names" left out, for plugin handlers. The SDK never turns an api refusal (such as `403 insufficient_scope`) into giving up by itself; the author decides.

A try is limited to 30 seconds. At the limit `ctx.signal` fires and the try counts as failed; if the plugin's code has not stopped 5 seconds later, the worker stops that plugin's process, which starts again on its next piece of work. A plugin's process may run up to as many handler calls at once as the worker has delivery lines (4), each for a different document; one document's events always come one at a time and in order.

## Considered Options

- **A plugin-only event object with delivery facts on it** (try number, plugin name): a second event shape to document, and one a future webhook would not match.
- **A low-level fetch with the token, beside or instead of the client**: plugin code would then hold the token, which "A plugin token is a one-hour psp_ token the worker makes and renews" rules out, and `request` already covers any route.
- **More context for handlers** (try number, delivery id): a field can be added later but never removed, and nothing needs these yet.
- **No give-up, as for built-in handlers**: a refusal no retry can fix (a missing scope) would cost 4 pointless tries over about 7 minutes.
- **Giving up by itself on every 4xx refusal**: some, such as `404` on a document still being saved, or `429`, are worth trying again; only the author knows.
- **One handler call at a time per plugin**: would need plugin-only delivery rules, which "A plugin is a handler that hears only events saved while it is on, that plugins may see, and that it did not cause" ruled out.

## Consequences

- Plugin authors must write handlers that are safe to run twice and at the same time for different documents; the plugin docs say so.
- A handler that ignores `ctx.signal` loses its process after 35 seconds, along with any other work that process was doing.
- "Failed" reads the same in the event panel whether the tries ran out or the plugin gave up; the reason tells them apart.
