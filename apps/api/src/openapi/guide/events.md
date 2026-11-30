# Events

PaperStack sends an event after each change to something the organization shares, such as a document, folder, tag, field, invite, membership or the organization itself. An event is sent exactly when the change writes an audit entry: a call that changes nothing sends nothing. Events go to PaperStack's own handlers (such as the one making thumbnails) and to plugins: a plugin hears the events its manifest lists, as the Developer guide's Events page explains. The Events section lists every one, so you know what each holds.

Each event name and version has its own entry, with when it is sent, its data and an example.

## The fields every event shares

| Field            | What it holds                                                                                                               |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `id`             | The event's own id. The same event delivered twice has the same id.                                                         |
| `name`           | The event's name, such as `document.created` or `folder.moved`.                                                             |
| `version`        | The version of that name's shape, a whole number starting at 1.                                                             |
| `happenedAt`     | When the change happened, the same moment as its audit entry.                                                               |
| `organizationId` | The organization the change happened in.                                                                                    |
| `doer`           | Who made the change: its `kind` (`person`, `system` or `not_signed_in`) and, for a person, their `userId`.                  |
| `subject`        | What changed: its `kind` (such as `document` or `membership`) and its `id`.                                                 |
| `auditEntryId`   | The audit entry that sent the event, or empty. Its `causedBy` leads to the change that started it, such as a folder delete. |

Next to them, `data` holds only ids and what changed, never names of people or things, emails, links or file text. A change carries `changes`, each field as `{ from, to }`. A number field's value is its exact decimal text, such as `"12.50"`.

## Delivery and order

An event is delivered at least once: the same event may arrive twice, so handle it in a way that is safe to run again, or skip an `id` you have already seen. Events about the same thing (the same `subject`) arrive in the order they happened; events about different things may arrive in any order.

## Reading events that grow

Ignore fields and list values you don't know yet. An event may gain a new field, a new value in a list of values (such as a new `change` kind) or a new event name in any release, without a new version.

## Changing an event

A released event name and version never breaks. Safe in the same version: a new field in `data` or `changes`, a new event name, a new value in a list of values. Anything else gets a new version, written next to the old one: removing or renaming a field, changing its type, a field that was always there becoming optional or empty, or removing a list value.

A new version is sent next to the old one, and every version that is sent stays sent for all of 1.x, until PaperStack 2.0. The older version is marked "replaced by version N", never "no longer sent". The Developer guide's [New PaperStack versions](https://github.com/octabyte-io/paperstack/blob/v1.0.0-rc.1/docs/guide/developer/new-paperstack-versions.md) page says what PaperStack promises for all of 1.x.

An entry may also carry marks. "Replaced by version N": a newer version is sent next to this one, and this one is still sent; `paperstack build` and `paperstack dev` warn a plugin listening to it. "Deprecated, use version N": this version is still sent, but move to version N. "Experimental": the event may change or go away in a minor release; nothing is experimental at 1.0.

When two versions of an event are sent side by side, they are one event: both carry the same `id`, and each listener gets the change once, in the version it chose. A plugin chooses in its manifest: `document.moved@2` hears version 2, and a bare `document.moved` hears the version sent at 1.0.
