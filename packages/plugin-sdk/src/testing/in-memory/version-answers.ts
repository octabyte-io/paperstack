// A document's versions, as the real api answers them: a new version added on top (its file the
// document's current one, the document taking its extension), the history newest first with real
// cursors, and an older version restored as a new version on top. Each sends `version.created`.
import { type Answer, pageOf } from './answer.js';
import { documentAnswer } from './document-answers.js';
import { Refusal, validationFailed } from './refusal.js';
import { duplicatesOf, fileOf, formOf, type SentFile, withExtensionOf } from './sent-files.js';
import type { SentForm } from './sent-form.js';
import { documentNotFound, documentOf, seenDocument } from './seen.js';
import { type Sight, sightOf } from './sight.js';
import {
  type Caller,
  currentOf,
  type Level,
  listCursor,
  type StoredDocument,
  type StoredVersion,
  type World,
} from './world.js';

const versionNotFound = () =>
  new Refusal('version_not_found', 'This version of the document does not exist.');

/** Whether `number` has a version number's shape: 1 or more, no sign, no leading zero. */
const isVersionNumber = (number: string) => /^[1-9][0-9]{0,8}$/u.test(number);

/**
 * Version `number` of the document in use `id` names: `404 document_not_found` unless `sight`
 * sees it, `403 level_too_low` unless its level there includes `needed`, then
 * `404 version_not_found` for a malformed number or one the document never had.
 */
export function versionOf(
  world: World,
  sight: Sight,
  id: string,
  number: string,
  needed: Level,
): { document: StoredDocument; version: StoredVersion } {
  const document = documentOf(world, sight, id, needed);
  const version = isVersionNumber(number) ? document.versions[Number(number) - 1] : undefined;
  if (!version) throw versionNotFound();
  return { document, version };
}

/** Adds `file` to `document` as its new version, by `caller`, and sends `version.created`. */
function addVersion(
  world: World,
  caller: Caller,
  document: StoredDocument,
  file: SentFile,
  { changeNote, restoredFrom }: { changeNote: string; restoredFrom: StoredVersion | null },
): StoredVersion {
  const now = world.now();
  const version: StoredVersion = {
    id: crypto.randomUUID(),
    number: currentOf(document).number + 1,
    fileName: file.fileName,
    mimeType: file.mimeType,
    bytes: file.bytes,
    sha256: file.sha256,
    changeNote,
    restoredFrom: restoredFrom?.number ?? null,
    createdAt: now,
    createdBy: caller.user,
    pluginTexts: new Map(),
  };
  document.versions.push(version);
  document.fileName = withExtensionOf(document.fileName, file.fileName);
  document.updatedAt = now;
  document.updatedBy = caller.user;
  world.send(caller, {
    name: 'version.created',
    subject: { kind: 'document', id: document.id },
    data: { versionId: version.id, restoredFromVersionId: restoredFrom?.id ?? null },
  });
  return version;
}

/** A Change note as the api reads it: spaces trimmed, on one line, at most 255 characters. */
function changeNoteOf(form: SentForm): string {
  const sent = form.get('changeNote');
  if (sent === null) return '';
  if (typeof sent !== 'string') {
    throw validationFailed([{ field: 'changeNote', message: 'Must be text.' }]);
  }
  const fieldNames = form.keys();
  if (
    fieldNames.includes('file') &&
    fieldNames.indexOf('changeNote') > fieldNames.indexOf('file')
  ) {
    throw validationFailed([{ field: 'changeNote', message: 'Must come before the file.' }]);
  }
  const note = sent.replace(/^[^\S\p{Cc}\u2028\u2029]+|[^\S\p{Cc}\u2028\u2029]+$/gu, '');
  const message = /[\p{Cc}\u2028\u2029]/u.test(note)
    ? 'Must be one line of text.'
    : Array.from(note).length > 255
      ? 'Must be at most 255 characters.'
      : undefined;
  if (message) throw validationFailed([{ field: 'changeNote', message }]);
  return note;
}

const addDocumentVersion: Answer = async ({ world, caller, path, request }) => {
  const sight = sightOf(world, caller);
  const document = documentOf(world, sight, path.id ?? '', 'edit');
  const form = await formOf(request);
  const changeNote = changeNoteOf(form);
  const file = fileOf(form);
  const version = addVersion(world, caller, document, file, { changeNote, restoredFrom: null });
  const duplicateOf = duplicatesOf(world, sight, file.sha256, { versionId: version.id });
  return { status: 201, body: { ...documentAnswer(world, sight, document), duplicateOf } };
};

const versionCursor = listCursor(
  (value): value is { number: number } =>
    typeof value === 'object' &&
    value !== null &&
    Object.keys(value).join(',') === 'number' &&
    Number.isInteger((value as { number: unknown }).number),
);

const listDocumentVersions: Answer = ({ world, caller, path, query }) => {
  const sight = sightOf(world, caller);
  const document = seenDocument(world, sight, path.id ?? '');
  if (!document) throw documentNotFound();
  const sent = typeof query.cursor === 'string' ? query.cursor : undefined;
  const cursor = sent === undefined ? undefined : versionCursor.read(sent);
  if (sent !== undefined && !cursor) {
    throw validationFailed([{ field: 'cursor', message: 'Is not a cursor this list gave out.' }]);
  }
  const rows = document.versions
    .filter((version) => !cursor || version.number < cursor.number)
    .toReversed();
  return {
    status: 200,
    body: pageOf(
      rows,
      query.limit as number,
      (version) => ({
        number: version.number,
        fileName: version.fileName,
        mimeType: version.mimeType,
        sizeBytes: version.bytes.length,
        sha256: version.sha256,
        changeNote: version.changeNote,
        restoredFrom: version.restoredFrom,
        createdAt: version.createdAt.shown,
        createdBy: version.createdBy,
      }),
      (last) => versionCursor.encode({ number: last.number }),
    ),
  };
};

const restoreDocumentVersion: Answer = ({ world, caller, path }) => {
  const sight = sightOf(world, caller);
  const { document, version } = versionOf(world, sight, path.id ?? '', path.number ?? '', 'edit');
  if (version.number === currentOf(document).number) {
    throw new Refusal('version_is_current', 'This version is already the current one.');
  }
  addVersion(world, caller, document, version, { changeNote: '', restoredFrom: version });
  // A restore never warns about the copy it was asked for.
  return { status: 201, body: { ...documentAnswer(world, sight, document), duplicateOf: [] } };
};

export const versionAnswers: Readonly<Record<string, Answer>> = {
  addDocumentVersion,
  listDocumentVersions,
  restoreDocumentVersion,
};
