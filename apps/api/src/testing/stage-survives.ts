import { createHash } from 'node:crypto';
import { expect } from 'vitest';
import type { DefaultLevel } from '../database/schema/index.js';
import { callApi, readApi as read } from './folder-access.js';
import {
  type AuditSeen,
  type Document,
  type Levels,
  levelByRole,
  type Person,
  type Stage,
  stagesUpTo,
} from './stage-fills.js';
import type { StartingPoint } from './starting-points.js';
import { signInAs } from './users.js';
import { expectPluginsSurvive } from './plugins-survive.js';

// The one "everything survives" check of the upgrade walk (ADR 0132): an api started on a stage's
// database still shows everything the fills up to it made (see `stage-fills.ts`), through
// `/api/v1` as the people the fills made, with no worker running.

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const byName = <T extends { name: string }>(a: T, b: T) => a.name.localeCompare(b.name);
const byTitle = <T extends { title: string }>(a: T, b: T) => a.title.localeCompare(b.title);

/** Answers the bytes of `GET path` as `cookie`, failing unless it is a 200. */
async function download(url: string, cookie: string, path: string): Promise<Buffer> {
  const response = await fetch(`${url}${path}`, { headers: { cookie } });
  expect(response.status, `GET ${path}`).toBe(200);
  return Buffer.from(await response.arrayBuffer());
}

interface Listed<T> {
  items: T[];
  nextCursor?: string | null;
}

/** Every item of the list at `path` (asked with `query`, each part `&`-led), page after page. */
async function readAll<T>(url: string, cookie: string, path: string, query = ''): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | null | undefined;
  do {
    const after = cursor ? `&cursor=${encodeURIComponent(cursor)}` : '';
    const page = await read<Listed<T>>(url, cookie, `${path}?limit=100${query}${after}`);
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return items;
}

interface ListedDocument {
  id: string;
  title: string;
  fileName: string;
  description: string;
  mimeType: string;
  createdBy: { name: string };
  folder: { name: string } | null;
  tags: { name: string }[];
  values: { fieldId: string; value: unknown }[];
  thumbnailUrl: string | null;
  level: string;
}

interface ListedField {
  id: string;
  name: string;
  type: string;
  options?: { id: string; name: string }[];
}

interface ListedVersion {
  number: number;
  fileName: string;
  changeNote: string;
  restoredFrom: number | null;
}

/** Who a check signs in as. */
interface SignedIn {
  person: Person;
  cookie: string;
}

/** Each person's level on each of `things` by name, `null` meaning they can't see it. */
function levelsSeenBy(
  person: Person,
  things: readonly { name: string; levels?: Levels }[],
  defaultLevel: DefaultLevel,
): Record<string, string> {
  const seen: Record<string, string> = {};
  for (const { name, levels } of things) {
    const level =
      levels && person.name in levels
        ? levels[person.name]
        : levelByRole(person.role, defaultLevel);
    if (level) seen[name] = level;
  }
  return seen;
}

/**
 * Checks that the latest api at `url`, started on the walk's copy of the last of `points` (every
 * starting point up to it, oldest first), still shows everything their fills made, through
 * `/api/v1` as the people they made, and by SQL on its database at `databaseUrl` for what the api
 * never shows (plugin secrets and plugin data).
 */
export async function expectStageSurvives(
  url: string,
  databaseUrl: string,
  points: readonly StartingPoint[],
): Promise<void> {
  const had = stagesUpTo(points);
  const owner = had.people.find(({ role }) => role === 'owner');
  if (!owner) throw new Error('The fills made no owner');
  const cookie = await signInAs(url, owner.email, owner.password);
  await expectOrganizationSurvives(url, cookie, had);
  const fields = await expectNamesSurvive(url, cookie, had);
  const documents = await expectDocumentsSurvive(url, cookie, had, fields);
  await expectAccessSurvives(url, { person: owner, cookie }, had, documents);
  await expectAuditSurvives(url, cookie, had.audit);
  await expectTokensSurvive(url, had);
  await expectPluginsSurvive(url, cookie, databaseUrl, points);
}

/** The organization and its people with their roles; the logo's file comes back whole. */
async function expectOrganizationSurvives(
  url: string,
  cookie: string,
  had: Required<Stage>,
): Promise<void> {
  const organization = await read<{
    name: string;
    slug: string;
    logoUrl: string | null;
    defaultLevel: string;
  }>(url, cookie, '/api/v1/organization');
  expect({
    name: organization.name,
    slug: organization.slug,
    defaultLevel: organization.defaultLevel,
  }).toEqual({
    name: had.organization.name,
    slug: had.organization.slug,
    defaultLevel: had.defaultLevel,
  });
  const logo = organization.logoUrl && sha256(await download(url, cookie, organization.logoUrl));
  expect(logo).toBe(had.organization.logoSha256);
  const team = await read<
    Listed<Omit<Person, 'password' | 'deactivated'> & { deactivatedAt: string | null }>
  >(url, cookie, '/api/v1/memberships');
  expect(
    team.items
      .map(({ name, email, role, deactivatedAt }) => ({
        name,
        email,
        role,
        deactivated: deactivatedAt !== null,
      }))
      .sort(byName),
  ).toEqual(
    had.people
      .map(({ name, email, role, deactivated }) => ({ name, email, role, deactivated }))
      .sort(byName),
  );
}

/** Folders with their access, tags and fields; answers the fields. */
async function expectNamesSurvive(
  url: string,
  cookie: string,
  had: Required<Stage>,
): Promise<ListedField[]> {
  const folders = await read<
    Listed<{ id: string; name: string; parentId: string | null; limited: boolean }>
  >(url, cookie, '/api/v1/folders');
  const folderName = (id: string | null) =>
    folders.items.find((folder) => folder.id === id)?.name ?? null;
  const seen = await Promise.all(
    folders.items.map(async ({ id, name, parentId }) => {
      const access = await read<{
        limited: boolean;
        people: { user: { name: string }; level: string }[];
      }>(url, cookie, `/api/v1/folders/${id}/access`);
      return {
        name,
        parent: folderName(parentId),
        limited: access.limited,
        people: Object.fromEntries(access.people.map(({ user, level }) => [user.name, level])),
      };
    }),
  );
  expect(seen.sort(byName)).toEqual(
    had.folders
      .map(({ name, parent, limited = false, people = {} }) => ({ name, parent, limited, people }))
      .sort(byName),
  );
  const tags = await read<Listed<{ name: string; color: string }>>(url, cookie, '/api/v1/tags');
  expect(tags.items.map(({ name, color }) => ({ name, color })).sort(byName)).toEqual(
    [...had.tags].sort(byName),
  );
  const fields = await read<Listed<ListedField>>(url, cookie, '/api/v1/fields');
  expect(
    fields.items.map(({ name, type, options }) => ({
      name,
      type,
      ...(options ? { options: options.map((option) => option.name) } : {}),
    })),
  ).toEqual(had.fields);
  return fields.items;
}

/** What `version` of `document` shows, its file and thumbnail by SHA-256. */
async function versionSeen(
  url: string,
  cookie: string,
  document: ListedDocument,
  version: ListedVersion,
) {
  const path = `/api/v1/documents/${document.id}/versions/${String(version.number)}`;
  const thumbnail = await fetch(`${url}${path}/thumbnail`, { headers: { cookie } });
  return {
    sha256: sha256(await download(url, cookie, `${path}/download`)),
    fileName: version.fileName,
    changeNote: version.changeNote,
    restoredFrom: version.restoredFrom,
    thumbnailSha256:
      thumbnail.status === 200 ? sha256(Buffer.from(await thumbnail.arrayBuffer())) : null,
  };
}

/**
 * Every document with its details, tags, folder, field values, access and file text, each of its
 * versions with its file byte for byte and the thumbnail made before the upgrade (never remade);
 * answers the documents as listed.
 */
async function expectDocumentsSurvive(
  url: string,
  cookie: string,
  had: Required<Stage>,
  fields: readonly ListedField[],
): Promise<ListedDocument[]> {
  const documents = await readAll<ListedDocument>(url, cookie, '/api/v1/documents');
  const optionName = (id: unknown) =>
    fields.flatMap(({ options }) => options ?? []).find((option) => option.id === id)?.name;
  const shown = (field: ListedField | undefined, value: unknown): unknown => {
    if (field?.type === 'user') return (value as { name: string }[]).map(({ name }) => name);
    if (field?.type === 'select') return optionName(value);
    if (field?.type === 'multi_select') return (value as string[]).map(optionName);
    return value;
  };
  const seen = await Promise.all(
    documents.map(async (document) => {
      const versions = await read<Listed<ListedVersion>>(
        url,
        cookie,
        `/api/v1/documents/${document.id}/versions`,
      );
      const oldestFirst = versions.items.sort((a, b) => a.number - b.number);
      expect(oldestFirst.map(({ number }) => number)).toEqual(
        oldestFirst.map((_, index) => index + 1),
      );
      const currentThumbnail = `/api/v1/documents/${document.id}/versions/${String(oldestFirst.length)}/thumbnail`;
      const access = await read<{
        limited: boolean;
        people: { user: { name: string }; savedLevel: string }[];
      }>(url, cookie, `/api/v1/documents/${document.id}/access`);
      const text = await read<{ state: string; text: string }>(
        url,
        cookie,
        `/api/v1/documents/${document.id}/text`,
      );
      return {
        title: document.title,
        fileName: document.fileName,
        description: document.description,
        mimeType: document.mimeType,
        createdBy: document.createdBy.name,
        folder: document.folder?.name ?? null,
        tags: document.tags.map(({ name }) => name).sort(),
        values: Object.fromEntries(
          document.values.map(({ fieldId, value }) => {
            const field = fields.find(({ id }) => id === fieldId);
            return [field?.name ?? fieldId, shown(field, value)];
          }),
        ),
        versions: await Promise.all(
          oldestFirst.map((version) => versionSeen(url, cookie, document, version)),
        ),
        // Whether the current version's thumbnail is shown; anything else listed, as listed.
        thumbnailShown: document.thumbnailUrl === currentThumbnail || document.thumbnailUrl,
        limitedTo: access.limited
          ? Object.fromEntries(access.people.map(({ user, savedLevel }) => [user.name, savedLevel]))
          : null,
        text: { state: text.state, text: text.text },
      };
    }),
  );
  expect(seen.sort(byTitle)).toEqual(
    had.documents.map((made) => expected(made, had)).sort(byTitle),
  );

  // Trashed long ago: deleted for good, so neither listed nor in the trash.
  const trash = await read<Listed<{ title: string }>>(url, cookie, '/api/v1/trash');
  for (const title of had.goneForGood) {
    expect(trash.items.map((item) => item.title)).not.toContain(title);
    expect(seen.map((document) => document.title)).not.toContain(title);
  }
  return documents;
}

/** What `made` should show, in the shape {@link expectDocumentsSurvive} reads it. */
function expected(made: Document, had: Required<Stage>) {
  const { versions, limitedTo } = made;
  return {
    title: made.title,
    fileName: made.fileName,
    description: made.description,
    mimeType: made.mimeType,
    createdBy: made.createdBy,
    folder: made.folder,
    values: made.values,
    tags: [...made.tags].sort(),
    versions: versions.map((version) => ({
      sha256: version.sha256,
      fileName: version.fileName ?? made.fileName,
      changeNote: version.changeNote ?? '',
      restoredFrom: version.restoredFrom ?? null,
      thumbnailSha256: version.thumbnailSha256 ?? null,
    })),
    thumbnailShown: versions.at(-1)?.thumbnailSha256 !== undefined || null,
    limitedTo: limitedTo ?? null,
    text: had.texts[made.title] ?? { state: 'not_read_yet', text: '' },
  };
}

/**
 * Everyone still active signs in with the password they had and sees exactly the documents and
 * folders they saw, each at the level they had there, and finds what they found; a deactivated
 * person can't sign in.
 */
async function expectAccessSurvives(
  url: string,
  owner: SignedIn,
  had: Required<Stage>,
  listed: readonly ListedDocument[],
): Promise<void> {
  expect(listed.length).toBe(had.documents.length);
  const signedIn: SignedIn[] = [owner];
  for (const person of had.people.filter((each) => each !== owner.person)) {
    if (person.deactivated) {
      const refused = await callApi(url, '', 'POST', '/api/v1/session', {
        email: person.email,
        password: person.password,
      });
      expect(refused.status, `${person.name} signs in`).toBe(403);
      continue;
    }
    signedIn.push({ person, cookie: await signInAs(url, person.email, person.password) });
  }
  for (const { person, cookie } of signedIn) {
    const documents = await readAll<ListedDocument>(url, cookie, '/api/v1/documents');
    expect(
      Object.fromEntries(documents.map(({ title, level }) => [title, level])),
      `${person.name}'s documents`,
    ).toEqual(
      levelsSeenBy(
        person,
        had.documents.map(({ title, levels }) => ({ name: title, levels })),
        had.defaultLevel,
      ),
    );
    const folders = await read<Listed<{ name: string; level: string }>>(
      url,
      cookie,
      '/api/v1/folders',
    );
    expect(
      Object.fromEntries(folders.items.map(({ name, level }) => [name, level])),
      `${person.name}'s folders`,
    ).toEqual(levelsSeenBy(person, had.folders, had.defaultLevel));
  }
  for (const { q, as, finds } of had.searches) {
    const searcher = signedIn.find(({ person }) => person.name === (as ?? owner.person.name));
    if (!searcher) throw new Error(`Nobody signed in as ${as ?? ''}`);
    const found = await read<Listed<{ title: string }>>(
      url,
      searcher.cookie,
      `/api/v1/search?q=${encodeURIComponent(q)}`,
    );
    expect(
      found.items.map(({ title }) => title).sort(),
      `${searcher.person.name} searches ${q}`,
    ).toEqual([...finds].sort());
  }
}

/** How the ids of the audit entries the fills made start; the api's own are UUIDv7s. */
const fillEntryStart = 'b0000000-';

interface ListedEntry {
  id: string;
  activity: string;
  doer: { name: string | null; pluginName: string | null };
  subject: { kind: string; name: string };
  details: Record<string, unknown>;
  causedBy: string | null;
  startedCount: number;
  accessToken: { name: string } | null;
}

/**
 * The audit log keeps every entry the fills made, unchanged, oldest first, each entry another
 * started right after it (the list folds them under it); entries the check's own sign-ins add
 * are left out.
 */
async function expectAuditSurvives(
  url: string,
  cookie: string,
  had: readonly AuditSeen[],
): Promise<void> {
  const path = '/api/v1/audit-entries';
  const starters = (await readAll<ListedEntry>(url, cookie, path))
    .filter(({ id }) => id.startsWith(fillEntryStart))
    .reverse();
  const entries: ListedEntry[] = [];
  for (const starter of starters) {
    entries.push(starter);
    if (starter.startedCount > 0)
      entries.push(...(await readAll<ListedEntry>(url, cookie, path, `&causedBy=${starter.id}`)));
  }
  const activityOf = (id: string | null) => entries.find((entry) => entry.id === id)?.activity;
  expect(
    entries.map((entry) => ({
      activity: entry.activity,
      doer: entry.doer.name,
      subject: { kind: entry.subject.kind, name: entry.subject.name },
      details: entry.details,
      ...(entry.causedBy ? { causedBy: activityOf(entry.causedBy) } : {}),
      ...(entry.accessToken ? { accessToken: entry.accessToken.name } : {}),
      ...(entry.doer.pluginName ? { doerPlugin: entry.doer.pluginName } : {}),
    })),
  ).toEqual(had);
}

/**
 * A kept access token still works with only its scopes, and lists so for its holder; an ended one
 * stays refused.
 */
async function expectTokensSurvive(url: string, had: Required<Stage>): Promise<void> {
  for (const token of had.tokens) {
    const call = (method: string, path: string, body?: unknown) =>
      callApi(url, '', method, path, body, { authorization: `Bearer ${token.token}` });
    const reads = await call('GET', '/api/v1/documents');
    if (token.ended) {
      expect(reads.status, `${token.name} reads`).toBe(401);
      continue;
    }
    expect(reads.status, `${token.name} reads`).toBe(200);
    expect((await call('GET', '/api/v1/memberships')).status, `${token.name} lists the team`).toBe(
      403,
    );
    const makesTag = await call('POST', '/api/v1/tags', { name: 'By token', color: 'blue' });
    expect(makesTag.status, `${token.name} makes a tag`).toBe(403);
    const holder = had.people.find(({ name }) => name === token.holder);
    if (!holder) throw new Error(`Nobody named ${token.holder}`);
    const theirs = await read<Listed<{ name: string; scopes: string[]; status: string }>>(
      url,
      await signInAs(url, holder.email, holder.password),
      '/api/v1/access-tokens',
    );
    // An ended token is deleted 30 days after it ended, so only working ones are listed.
    expect(theirs.items.map(({ name, scopes, status }) => ({ name, scopes, status }))).toEqual(
      had.tokens
        .filter((each) => each.holder === token.holder && !each.ended)
        .map(({ name, scopes }) => ({ name, scopes, status: 'working' })),
    );
  }
}
