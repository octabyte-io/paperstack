// Which events a plugin may hear, and the scope each one needs (see the ADR on plugins asking for
// access-token scopes): document, version, folder, tag, field, option and access-change events
// need `documents:read`; invite, membership and organization events need `team:read`. Part of the
// plugin contract: a new event or kind of thing fails the type check here until it says which
// scope sees it.
import type { PaperStackEvent } from '@octabyte-io/paperstack-api-client';

import type { EventName } from '../plugin.js';
import { type Scope, scopesGiving } from './scopes.js';

/** The kinds of thing an event happens to. */
type SubjectKind = PaperStackEvent['subject']['kind'];

/** The kind of thing each event PaperStack sends happens to, as the api client types it. */
const subjectKinds: { readonly [Name in EventName]: PaperStackEvent<Name>['subject']['kind'] } = {
  'document.created': 'document',
  'document.updated': 'document',
  'document.moved': 'document',
  'document.tagged': 'document',
  'document.untagged': 'document',
  'document.value_changed': 'document',
  'document.trashed': 'document',
  'document.restored': 'document',
  'document.deleted': 'document',
  'document.access_changed': 'document',
  'version.created': 'document',
  'version.text_saved': 'document',
  'version.text_read': 'document',
  'folder.created': 'folder',
  'folder.updated': 'folder',
  'folder.moved': 'folder',
  'folder.deleted': 'folder',
  'folder.access_changed': 'folder',
  'tag.created': 'tag',
  'tag.updated': 'tag',
  'tag.deleted': 'tag',
  'field.created': 'field',
  'field.updated': 'field',
  'field.deleted': 'field',
  'option.created': 'option',
  'option.updated': 'option',
  'option.deleted': 'option',
  'invite.created': 'invite',
  'invite.renewed': 'invite',
  'invite.cancelled': 'invite',
  'membership.created': 'membership',
  'membership.updated': 'membership',
  'membership.deactivated': 'membership',
  'membership.reactivated': 'membership',
  'organization.created': 'organization',
  'organization.updated': 'organization',
  'plugin.installed': 'plugin',
  'plugin.enabled': 'plugin',
  'plugin.disabled': 'plugin',
  'plugin.uninstalled': 'plugin',
  'plugin.data_deleted': 'plugin',
  'plugin.updated': 'plugin',
};

/** The scope that lets a plugin hear events about each kind of thing; `null` for none. */
const kindScopes: Readonly<Record<SubjectKind, Scope | null>> = {
  document: 'documents:read',
  folder: 'documents:read',
  tag: 'documents:read',
  field: 'documents:read',
  option: 'documents:read',
  invite: 'team:read',
  membership: 'team:read',
  organization: 'team:read',
  // Plugin events are for the event log and webhooks; no plugin ever hears them (ADR 0077).
  plugin: null,
};

/** Each event a plugin may hear, by name, with the scope it needs. */
export const hearableEvents: ReadonlyMap<string, Scope> = new Map(
  Object.entries(subjectKinds).flatMap(([name, kind]) => {
    const scope = kindScopes[kind];
    return scope === null ? [] : [[name, scope] as const];
  }),
);

/**
 * Whether a plugin holding `held` (its approved scopes) may hear `event`: only an event a plugin
 * may hear at all, whose needed scope `held` gives ("write includes read").
 */
export function scopesHear(held: readonly string[], event: string): boolean {
  const needed = hearableEvents.get(event);
  return needed !== undefined && scopesGiving(needed).some((scope) => held.includes(scope));
}
