# Events

PaperStack sends an **Event** after each change to something an organization shares: a document
added, moved or tagged, a folder renamed, a tag deleted, a person invited, and so on. A plugin hears
the events its manifest lists and does its work in their handlers. This page explains how a plugin
hears them and what it may count on.

Every event, with its versions, when it is sent, its data and an example, is listed in the Events
section of your PaperStack's API docs, at `/api/docs` (`http://127.0.0.1:3000/api/docs` while you
run `npm run dev`). This page never copies that list: read it there.

## Hearing an event

List each event the plugin hears once in the manifest's `events`, and give its handler in
`definePlugin`'s `events` under the same entry. The plugin's scopes must let it see the event's
thing (see [Which scopes to ask for](authentication.md#which-scopes-to-ask-for)):

<!-- copied from packages/plugin-sdk/src/testing/guide/invoice-checker/manifest.json -->

```json
"scopes": ["documents:write", "tags:write"],
"events": ["document.created"],
```

<!-- copied from packages/plugin-sdk/src/testing/guide/invoice-checker/src/events.ts -->

```ts
export const events: EventHandlers = {
  'document.created': async (event, ctx) => {
    const document = await ctx.api.documents.get({ path: { id: event.subject.id } });
    if (!isInvoice(document.title)) return;
    const tag = await invoiceTag(ctx);
    await ctx.api.documents.addTag({ path: { id: document.id, tagId: tag.id } });
    ctx.log.info(`Tagged document ${document.id} as an invoice`);
  },
};
```

A handler gets the event exactly as PaperStack publishes it, and the plugin's context. The event
carries its `id`, its `name` and `version`, when it `happenedAt`, its `doer`, its `subject` (the
kind of thing that changed and its id) and its `data`. The data holds only ids and what changed,
never names, titles or file text: read those through `ctx.api` (see
[Calling the API](calling-the-api.md)). Returning means done; throwing means a failed try.

A plugin hears an event only when all of these hold:

- the plugin was on in the event's organization when the event happened (turning it on never
  replays the past, and turning it off drops what was still waiting);
- its scopes let it see the event's thing, and the thing isn't limited (see
  [What a plugin sees](how-a-plugin-works.md#what-a-plugin-sees));
- the plugin didn't cause the event itself, so tagging a document in a `document.tagged` handler
  never loops.

## Event versions

An entry in `events` is a bare name, such as `"document.moved"`, or a name with the version the
plugin hears, such as `"document.moved@2"`. A bare name hears the version sent at 1.0, for good.
`name@N` must name a version
PaperStack still sends, or the manifest check refuses the plugin. The handler is typed as exactly
that version, and gets each change once, in it. When PaperStack sends a newer version next to an
older one, both carry the same event `id`.

## At least once

Each event reaches the plugin at least once: after a crash or a lost answer, the same event may
come again. So handling one twice must be safe. Adding a tag that is already there is fine;
counting something twice is not, so keep the `id` of each event you counted, and skip one you
already have.

## Order

Each document's events reach the plugin in order, one after the other, while events of different
documents may run side by side and in any order.

One exception: a delivery that failed for good can be retried by the Owner or an Admin on
Settings → System. It then goes ahead of that document's events still waiting for the plugin, but
after those already delivered, so a retried event may arrive after newer ones. Don't take an
event's data as the document's state now: re-read the document with `ctx.api` before acting on it.

## Events that grow

An event may gain a new field, a new value in a list of values (such as a new kind of change) or a
new event name in any release, without a new version. So ignore fields and values you don't know
yet. Anything that would break you, such as a field removed or renamed, comes as a new version
next to the old one, and your manifest entry keeps hearing the version it names.

## Failing and giving up

A handler that throws, or takes more than 30 seconds (`ctx.signal` fires at the limit), has failed
that try. PaperStack tries it again, 5 tries in all, the waits doubling from 30 seconds, while that
document's later events wait behind it. After the last try the event is set aside for your plugin
as failed, and the document's other events go on.

When trying again can't help, throw `GiveUp` with a reason to fail the event at once. Here the PDF
tagger gives up when it lacks a scope, and lets any other error be tried again:

<!-- copied from packages/plugin-sdk/src/testing/guide/pdf-tagger/src/index.ts -->

```ts
async function tagIfPdf(ctx: Context, id: string): Promise<void> {
  const document = await ctx.api.documents.get({ path: { id } });
  if (document.mimeType !== 'application/pdf') return;
  try {
    const tag = await tagNamed(ctx, ctx.settings.tagName);
    await ctx.api.documents.addTag({ path: { id, tagId: tag.id } });
  } catch (error) {
    if (error instanceof PaperStackError && error.code === 'insufficient_scope') {
      throw new GiveUp(`Can’t tag document ${id}: ${error.detail}`);
    }
    throw error;
  }
  ctx.log.info(`Tagged document ${id}`);
}
```

A document deleted before your handler runs answers `404 document_not_found`: that is usually a
reason to end quietly, not to fail. `refusalOf(error)` tells such a refusal apart from any other
error. The Owner and Admins see failed events on Settings → System, with the error, and may retry
them. In tests, `ps.failedEvents` lists them (see [Testing your plugin](testing.md#retries)).
