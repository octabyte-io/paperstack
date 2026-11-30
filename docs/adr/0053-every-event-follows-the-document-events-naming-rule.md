# Every event follows the document events' naming rule

The events for folders, access, tags, fields, options, invites, people and the organization are named by the same rule as the document events (ADR 0047): two parts, `thing.past_tense`, each starting at version 1. The plain words `created`, `updated` and `deleted` are used where they fit, and a word of its own only for a kind of change some code would listen for on its own. Several activities may send one name, and the data says what changed.

- **Folders:** `folder.created`, `folder.updated` (renamed), `folder.moved`, `folder.deleted`.
- **Tags, fields, options:** `tag.created`, `tag.updated`, `tag.deleted`, and the same for `field.*` and `option.*` (the activities' "edited" becomes `updated`).
- **Access:** all five access activities of a folder (limited, opened, person added, person removed, level changed) send `folder.access_changed`, and the document's five send `document.access_changed`. Everything that listens reacts the same way: it works out again who may see what.
- **People** are memberships, never users: a user can be in several organizations and is never deleted. Role changed sends `membership.updated`, deactivated `membership.deactivated`, reactivated `membership.reactivated`.
- **Invites:** sent sends `invite.created`; resent and a new link made both send `invite.renewed` (a fresh link and end date; the data says whether an email went out); cancelled sends `invite.cancelled`; accepted sends `membership.created`, the lasting new thing, whose data names the invite it came from. An invite that runs out writes no entry and sends nothing.
- **Organization:** set up sends `organization.created`; edited, default level changed, logo changed and logo removed all send `organization.updated` (a removed logo goes to empty). "Tenant" is never used.

## Considered Options

- **One event name per activity** (`folder.renamed`, `folder.person_added`, `membership.role_changed`): the audit log's fine grain, but listeners would have to know every way a thing changes, and it breaks with the document events.
- **One `folder.updated` for renames and moves:** code that only cares about moves would have to dig through every edit.
- **The first design's and the demo's names** (`user.invited`, `user.updated`, `user.deleted`, `tenant.created`): "user", "deleted" and "tenant" say things that are untrue in PaperStack's words.
- **`invite.accepted` for an accepted invite:** team-list code would listen to an invite name to learn of a new member; one entry sends one event, so it cannot send both.
