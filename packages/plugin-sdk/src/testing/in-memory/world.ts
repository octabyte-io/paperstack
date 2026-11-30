// What the in-memory PaperStack holds for its one organization: the people and the plugin who
// call it, the folders, documents with their versions and tags, the trash, who has access to
// what, the events each change sends, and a clock whose times never repeat, so every list keeps
// one order.
import type { Answer, PaperStackEvent } from '@octabyte-io/paperstack-api-client';

import type { Role } from '../../roles.js';
import type { AnyEvent } from '../event-delivery.js';
import type { Scope } from '../../manifest/scopes.js';
import { entryOf, type KeptEntry } from './audit-trail.js';
import { pluginsMaySee } from './sight.js';

/** A user as answers name one. */
export interface UserRef {
  readonly id: string;
  readonly name: string;
  readonly deactivated: boolean;
}

/** What one person may do inside one folder, each level including every level before it. */
export const levels = ['view', 'download', 'upload', 'edit', 'delete', 'manage'] as const;

export type Level = (typeof levels)[number];

/** Someone in the organization: their user, their membership and its role. */
export interface Person {
  readonly user: UserRef;
  readonly membershipId: string;
  readonly role: Role;
  readonly email: string;
  /** When they joined the organization. */
  readonly joinedAt: Moment;
}

/** The plugin a person's call comes through, from its screen: its name and approved scopes. */
interface Through {
  readonly name: string;
  readonly scopes: readonly Scope[];
}

/**
 * Who makes a call: a signed-in person (from a plugin's screen, `through` that plugin: never more
 * than the person, never more than the plugin), or the plugin under test with its approved scopes.
 */
export type Caller =
  | ({ readonly kind: 'person'; readonly through?: Through } & Person)
  | {
      readonly kind: 'plugin';
      readonly user: UserRef;
      readonly name: string;
      readonly scopes: readonly Scope[];
    };

/** PaperStack itself, doing what no one asked for, such as reading a version's file text. */
export const system = { kind: 'system' } as const;

/** Who a change is by: a caller, or PaperStack itself. */
export type Doer = Caller | typeof system;

/** A moment, as answers show it (to the millisecond) and as cursors carry it (to the microsecond). */
export interface Moment {
  readonly shown: string;
  readonly exact: string;
}

/** The words one plugin handed in for a version (its plugin text), kept as the api keeps them. */
export interface StoredPluginText {
  readonly text: string;
  readonly cut: boolean;
  readonly savedAt: Moment;
}

/**
 * One version of a document: its file, kept whole, the words a test set as its file text, and the
 * words each plugin handed in.
 */
export interface StoredVersion {
  readonly id: string;
  readonly number: number;
  readonly fileName: string;
  readonly mimeType: string;
  readonly bytes: Uint8Array;
  /** The file's SHA-256, hex, as the duplicate check compares files. */
  readonly sha256: string;
  readonly changeNote: string;
  readonly restoredFrom: number | null;
  readonly createdAt: Moment;
  readonly createdBy: UserRef;
  /**
   * How reading its file text ended, as a test set it: its words once read, or failed; none means
   * not read yet.
   */
  fileText?: { readonly state: 'read'; readonly text: string } | { readonly state: 'failed' };
  /** Each plugin's text, by the plugin's name: one per plugin, replaced by its next hand-in. */
  readonly pluginTexts: Map<string, StoredPluginText>;
}

/** Where a document in the trash came from: when, by whom, and whether only the Owner and Admins see it. */
interface Trashed {
  readonly at: Moment;
  readonly by: UserRef;
  leftToOwnerAndAdmins: boolean;
}

export interface StoredDocument {
  readonly id: string;
  title: string;
  fileName: string;
  description: string;
  readonly createdAt: Moment;
  readonly createdBy: UserRef;
  updatedAt: Moment;
  updatedBy: UserRef;
  /** The ids of the tags it carries. */
  readonly tagIds: Set<string>;
  /** The folder it sits in; `null` at the top. */
  folderId: string | null;
  limited: boolean;
  /** Its people with access, by membership id: only while it is limited. */
  readonly people: Map<string, Level>;
  /** Oldest first; the last is the current version. */
  readonly versions: StoredVersion[];
  /** Its values, by field id. */
  readonly values: Map<string, StoredValue>;
  /** Set while it is in the trash. */
  trashed: Trashed | undefined;
}

export interface StoredFolder {
  readonly id: string;
  parentId: string | null;
  name: string;
  limited: boolean;
  readonly createdAt: Moment;
  updatedAt: Moment;
  /** Its people with access, by membership id. */
  readonly people: Map<string, Level>;
}

export interface StoredTag {
  readonly id: string;
  name: string;
  color: string;
  readonly createdAt: Moment;
}

/** The types a field may be, as the public file (and so the api-client) lists them. */
type FieldType = Answer<'POST /api/v1/fields'>['type'];

/** One of a select or multi-select field's options. */
export interface StoredOption {
  readonly id: string;
  name: string;
  color: string;
}

/** One of the organization's fields; its options in their order (none for a type without them). */
export interface StoredField {
  readonly id: string;
  name: string;
  readonly type: FieldType;
  allowMultiple: boolean;
  /** In the field's order. */
  options: StoredOption[];
}

/**
 * A document's value in one field: text (a number, a date, a moment or a link as text too), a yes/no
 * answer, a select field's option id, or a list of user ids (in the order kept) or of option ids.
 */
export type StoredValue = string | boolean | readonly string[];

/**
 * An event, at any version of its name (a test may send an older one by hand), with which plugin
 * caused it (none when a person did) and when it was sent, exactly.
 */
export interface SentEvent {
  readonly event: AnyEvent;
  readonly causedBy: string | undefined;
  readonly sentAt: Moment['exact'];
}

/** Every event the test environment sends; a change can send no other. */
export const eventsSent = [
  'document.created',
  'document.updated',
  'document.moved',
  'document.tagged',
  'document.untagged',
  'document.trashed',
  'document.restored',
  'document.deleted',
  'document.access_changed',
  'version.created',
  'version.text_saved',
  'version.text_read',
  'folder.created',
  'folder.updated',
  'folder.moved',
  'folder.deleted',
  'folder.access_changed',
  'tag.created',
  'tag.updated',
  'tag.deleted',
  'field.created',
  'field.updated',
  'field.deleted',
  'option.created',
  'option.updated',
  'option.deleted',
  'document.value_changed',
] as const satisfies readonly PaperStackEvent['name'][];

/**
 * The events only changes made in PaperStack's own screens send: inviting, joining, a new role,
 * deactivating and reactivating, and setting up and changing the organization. No public operation
 * causes them, so the test environment never sends them by itself: a test hands one over by hand.
 */
export const eventsFromScreensOnly = [
  'invite.created',
  'invite.renewed',
  'invite.cancelled',
  'membership.created',
  'membership.updated',
  'membership.deactivated',
  'membership.reactivated',
  'organization.created',
  'organization.updated',
] as const satisfies readonly PaperStackEvent['name'][];

/** What an event names: its kind and id, and the data of its own name. */
export interface NewEvent {
  readonly name: (typeof eventsSent)[number];
  readonly subject: { readonly kind: string; readonly id: string };
  readonly data: Readonly<Record<string, unknown>>;
  /** The events this change started, each sent after it (a knock-on change sends its own). */
  readonly started?: readonly NewEvent[];
}

const pad = (number: number, digits: number) => String(number).padStart(digits, '0');

/** The current version of `document`: the one with the highest number. */
export const currentOf = (document: StoredDocument): StoredVersion => {
  const current = document.versions.at(-1);
  if (!current) throw new Error(`Document ${document.id} has no version`);
  return current;
};

/** One organization's PaperStack, kept in memory. */
export class World {
  readonly organizationId = crypto.randomUUID();
  readonly organizationName = 'Acme Docs';
  /** The level everyone gets on an open folder that doesn't name them, and at the top. */
  readonly defaultLevel: Exclude<Level, 'manage'> = 'delete';
  /** Everyone in the organization, by user id. */
  readonly people = new Map<string, Person>();
  readonly folders = new Map<string, StoredFolder>();
  readonly documents = new Map<string, StoredDocument>();
  readonly tags = new Map<string, StoredTag>();
  /** In the organization's order. */
  fields: StoredField[] = [];
  /** The organization's logo, a PNG under its own id; none unless one is set. */
  logo: { readonly id: string; readonly bytes: Uint8Array } | undefined;
  /** Every audit entry, oldest first. */
  readonly auditEntries: KeptEntry[] = [];
  /** Events sent and not yet handed on, oldest first: only those plugins may hear. */
  readonly events: SentEvent[] = [];
  /** Whether plugins could hear the latest event about each document and folder, by kind and id. */
  readonly #judged = new Map<string, boolean>();
  /** The last name each subject went by, by kind and id, for the entries of ones now gone. */
  readonly #names = new Map<string, string>();
  #lastMicroseconds = 0;

  /** Adds someone to the organization with `role`, and answers them. */
  addPerson(name: string, role: Role): Person {
    const id = crypto.randomUUID();
    const email = `${name.toLowerCase().replace(/[^a-z0-9]+/gu, '.')}.${id.slice(0, 8)}@example.com`;
    const person = {
      user: { id, name, deactivated: false },
      membershipId: crypto.randomUUID(),
      role,
      email,
      joinedAt: this.now(),
    };
    this.people.set(id, person);
    return person;
  }

  /** The person whose membership is `membershipId`. */
  personByMembership(membershipId: string): Person | undefined {
    return [...this.people.values()].find((person) => person.membershipId === membershipId);
  }

  /** Now, always later than the last time asked, by at least a microsecond. */
  now(): Moment {
    const microseconds = Math.max(Date.now() * 1000, this.#lastMicroseconds + 1);
    this.#lastMicroseconds = microseconds;
    const shown = new Date(Math.floor(microseconds / 1000)).toISOString();
    return { shown, exact: `${shown.slice(0, 23)}${pad(microseconds % 1000, 3)}Z` };
  }

  /** Sends the event of a change `doer` made, to be handed on when the test settles. */
  send(doer: Doer, change: NewEvent): void {
    this.sendAll(doer, [change]);
  }

  /**
   * Sends the events of one change `doer` made, as the real api saves them: those starting
   * nothing first, then each that started others followed by what it started. Each is judged
   * right after the change: plugins never hear one about a limited document, or about a document
   * or folder hidden from them, nor the end of one whose last event they couldn't hear. Each also
   * leaves its audit entry, kept simply (see `audit-trail.ts`), a started one under its starter's.
   */
  sendAll(doer: Doer, changes: readonly NewEvent[]): void {
    const ordered: { change: NewEvent; starter?: NewEvent }[] = [
      ...changes.filter((change) => !change.started?.length).map((change) => ({ change })),
      ...changes
        .filter((change) => change.started?.length)
        .flatMap((starter) => [
          { change: starter },
          ...(starter.started ?? []).map((change) => ({ change, starter })),
        ]),
    ];
    const happenedAt = this.now();
    const entries = new Map<NewEvent, KeptEntry>();
    for (const { change, starter } of ordered) {
      const key = `${change.subject.kind} ${change.subject.id}`;
      const seen = this.pluginsMaySeeNow(change.subject);
      if (change.subject.kind === 'document' || change.subject.kind === 'folder') {
        this.#judged.set(key, seen);
      }
      const causedBy = starter && entries.get(starter);
      const entry = entryOf(this, doer, change, { happenedAt, causedBy: causedBy?.id ?? null });
      if (causedBy) causedBy.startedCount += 1;
      entries.set(change, entry);
      this.auditEntries.push(entry);
      if (seen)
        this.events.push({
          event: this.#eventOf(doer, change, happenedAt.shown, entry.id),
          causedBy: doer.kind === 'plugin' ? doer.name : undefined,
          sentAt: happenedAt.exact,
        });
    }
  }

  /**
   * Whether plugins may see what `subject` names now: a document or folder that is gone as its
   * last event was judged (hidden when none was), anything else as `pluginsMaySee` says.
   */
  pluginsMaySeeNow(subject: { readonly kind: string; readonly id: string }): boolean {
    return (
      pluginsMaySee(this, subject) ?? this.#judged.get(`${subject.kind} ${subject.id}`) ?? false
    );
  }

  /** The name `subject` goes by now, or the last name it went by once it is gone. */
  nameOf(subject: { readonly kind: string; readonly id: string }): string {
    const key = `${subject.kind} ${subject.id}`;
    const name = currentNameOf(this, subject);
    if (name !== undefined) this.#names.set(key, name);
    return name ?? this.#names.get(key) ?? '';
  }

  /** The field `id` names, if the organization has it. */
  fieldById(id: string): StoredField | undefined {
    return this.fields.find((field) => field.id === id);
  }

  #eventOf(doer: Doer, change: NewEvent, happenedAt: string, auditEntryId: string) {
    return {
      id: crypto.randomUUID(),
      name: change.name,
      version: 1,
      happenedAt,
      organizationId: this.organizationId,
      doer: {
        kind: doer.kind,
        userId: doer.kind === 'person' ? doer.user.id : null,
        pluginName: doer.kind === 'plugin' ? doer.name : null,
      },
      subject: change.subject,
      auditEntryId,
      data: change.data,
    } as unknown as PaperStackEvent;
  }
}

/** The name `subject` goes by in `world` now; none once it is gone. */
function currentNameOf(
  world: World,
  { kind, id }: { readonly kind: string; readonly id: string },
): string | undefined {
  switch (kind) {
    case 'document':
      return world.documents.get(id)?.title;
    case 'folder':
      return world.folders.get(id)?.name;
    case 'tag':
      return world.tags.get(id)?.name;
    case 'field':
      return world.fieldById(id)?.name;
    case 'option':
      return world.fields.flatMap((field) => field.options).find((option) => option.id === id)
        ?.name;
    default:
      return undefined;
  }
}

/**
 * A list's opaque cursor, as the real api makes it: base64url of the JSON of where a page ends.
 * `read` answers the position a cursor this list gave out encodes, and nothing for any other.
 */
export function listCursor<Position>(isPosition: (value: unknown) => value is Position) {
  const encode = (position: Position): string =>
    Buffer.from(JSON.stringify(position)).toString('base64url');
  const read = (cursor: string): Position | undefined => {
    try {
      const value: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString());
      return isPosition(value) && encode(value) === cursor ? value : undefined;
    } catch {
      return undefined;
    }
  };
  return { encode, read };
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/** Whether `id` has the shape of an id; anything else is answered as not found, never probed. */
export const isId = (id: string): boolean => uuid.test(id);

/** The document `documentId` names in `world`, for a test's own helper: else a plain error. */
function documentForTest(world: World, documentId: string): StoredDocument {
  const document = isId(documentId) ? world.documents.get(documentId.toLowerCase()) : undefined;
  if (!document) throw new Error(`The test environment has no document ${documentId}.`);
  return document;
}

/** Which version of a document a test's own helper works on: its number, the current one if none. */
export interface WhichVersion {
  /** The version's number, as the api's paths give it: 1 for the document's first version. */
  readonly version?: number;
}

/**
 * The version of document `documentId` that `named` names, its current one if none, for a test's
 * own helper: else a plain error.
 */
export function versionForTest(
  world: World,
  documentId: string,
  { version: number }: WhichVersion = {},
): { readonly document: StoredDocument; readonly version: StoredVersion } {
  const document = documentForTest(world, documentId);
  if (number === undefined) return { document, version: currentOf(document) };
  const version = Number.isInteger(number) ? document.versions[number - 1] : undefined;
  if (!version) {
    const last = currentOf(document).number;
    const has = last === 1 ? 'only version 1' : `versions 1 to ${String(last)}`;
    throw new Error(`${document.fileName} has no version ${String(number)}: it has ${has}.`);
  }
  return { document, version };
}
