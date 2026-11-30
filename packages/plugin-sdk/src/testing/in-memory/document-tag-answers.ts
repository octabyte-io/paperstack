// A document's tags, changed as the real api changes them: one at a time (adding one already there
// or taking off one not there is fine, and sends nothing), or on many documents at once, all or
// nothing, never past the most tags a document may carry.
import { documentTagsMax } from '@paperstack/limits';

import type { Answer } from './answer.js';
import { documentAnswer } from './document-answers.js';
import { operations } from './public-file.js';
import { Refusal, validationFailed } from './refusal.js';
import { documentOf, requireOn, seenDocument } from './seen.js';
import { sightOf } from './sight.js';
import { tagOf } from './tag-answers.js';
import type { Caller, StoredDocument, World } from './world.js';

const tooManyTags = (documentIds?: readonly string[]) =>
  new Refusal(
    'too_many_tags',
    `A document can have at most ${String(documentTagsMax)} tags.`,
    documentIds && { documentIds },
  );

/** Sends the event of `tagId` going on (`document.tagged`) or off (`document.untagged`) `document`. */
const sendTagChange = (
  world: World,
  caller: Caller,
  name: 'document.tagged' | 'document.untagged',
  document: StoredDocument,
  tagId: string,
) => {
  world.send(caller, { name, subject: { kind: 'document', id: document.id }, data: { tagId } });
};

const addDocumentTag: Answer = ({ world, caller, path }) => {
  const sight = sightOf(world, caller);
  const document = documentOf(world, sight, path.id ?? '', 'edit');
  const tag = tagOf(world, path.tagId ?? '');
  if (!document.tagIds.has(tag.id)) {
    if (document.tagIds.size >= documentTagsMax) throw tooManyTags();
    document.tagIds.add(tag.id);
    sendTagChange(world, caller, 'document.tagged', document, tag.id);
  }
  return { status: 200, body: documentAnswer(world, sight, document) };
};

const removeDocumentTag: Answer = ({ world, caller, path }) => {
  const sight = sightOf(world, caller);
  const document = documentOf(world, sight, path.id ?? '', 'edit');
  const tag = tagOf(world, path.tagId ?? '');
  if (document.tagIds.delete(tag.id)) {
    sendTagChange(world, caller, 'document.untagged', document, tag.id);
  }
  return { status: 200, body: documentAnswer(world, sight, document) };
};

/** The most tags one bulk change may name in all: as many as the public file lets `add` hold. */
const bulkTagsMax =
  operations.find((operation) => operation.id === 'changeTagsOnDocuments')?.jsonBody?.properties
    ?.add?.maxItems ?? documentTagsMax;

interface BulkTagInput {
  readonly documentIds: readonly string[];
  readonly add?: readonly string[];
  readonly remove?: readonly string[];
}

/** Each id once, in lower case, in the order first sent. */
const once = (ids: readonly string[] = []) => [...new Set(ids.map((id) => id.toLowerCase()))];

/** The bulk change's own input checks, beyond what the public file says. */
function checkBulk(add: readonly string[], remove: readonly string[]): void {
  const errors = [
    ...(add.length === 0 && remove.length === 0
      ? [{ field: 'add', message: 'Send a tag to add or remove.' }]
      : []),
    ...(new Set([...add, ...remove]).size > bulkTagsMax
      ? [{ field: 'remove', message: `Send at most ${String(bulkTagsMax)} tags in all.` }]
      : []),
    ...(add.some((id) => remove.includes(id))
      ? [{ field: 'remove', message: "A tag can't be both added and removed." }]
      : []),
  ];
  if (errors.length > 0) throw validationFailed(errors);
}

const changeTagsOnDocuments: Answer = ({ world, caller, body }) => {
  const input = body as BulkTagInput;
  const documentIds = once(input.documentIds);
  const add = once(input.add);
  const remove = once(input.remove);
  checkBulk(add, remove);
  const sight = sightOf(world, caller);
  const missingDocuments = documentIds.filter((id) => !seenDocument(world, sight, id));
  if (missingDocuments.length > 0) {
    throw new Refusal(
      'document_not_found',
      'Some of these documents do not exist or you cannot see them.',
      { documentIds: missingDocuments },
    );
  }
  const documents = documentIds.map((id) => documentOf(world, sight, id));
  for (const document of documents) requireOn(sight, document, 'edit');
  const missingTags = [...add, ...remove].filter((id) => !world.tags.has(id));
  if (missingTags.length > 0) {
    throw new Refusal('tag_not_found', 'Some of these tags do not exist or you cannot see them.', {
      tagIds: missingTags,
    });
  }
  const full = documents.filter(
    (document) =>
      [...document.tagIds].filter((id) => !remove.includes(id) && !add.includes(id)).length +
        add.length >
      documentTagsMax,
  );
  if (add.length > 0 && full.length > 0) throw tooManyTags(full.map((document) => document.id));
  for (const tagId of remove) {
    for (const document of documents) {
      if (document.tagIds.delete(tagId)) {
        sendTagChange(world, caller, 'document.untagged', document, tagId);
      }
    }
  }
  for (const tagId of add) {
    for (const document of documents) {
      if (!document.tagIds.has(tagId)) {
        document.tagIds.add(tagId);
        sendTagChange(world, caller, 'document.tagged', document, tagId);
      }
    }
  }
  return {
    status: 200,
    body: { items: documents.map((document) => documentAnswer(world, sight, document)) },
  };
};

export const documentTagAnswers: Readonly<Record<string, Answer>> = {
  addDocumentTag,
  removeDocumentTag,
  changeTagsOnDocuments,
};
