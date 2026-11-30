// Automatic fill (see `GLOSSARY.md`): with its feature set to "Fill in automatically", AI writes
// what its run's answer holds itself, through its own token and the usual api calls, so the audit
// log names AI as the doer (ADR 0076), but only into what is still empty. Just before each write
// it reads the document again and applies the rule to what it finds then: a title only while it
// is still the one PaperStack made from the file name (the file name without its extension), a
// description only while it is empty; a tag (one of the organization's, matched by the caller)
// only while the document doesn't carry it, never removing one and never creating one; a field
// value only while the field is empty (a multi-select's options added one by one, one found gone
// skipped), and only a value its type's record lets it write (see `field-value-kinds.ts`): a date
// and time with no zone becomes a moment only on a person's own clock, so it waits for them. A
// document AI can no longer fetch (in the trash, hidden from plugins, deleted) gets nothing
// written, and once its version is no longer current the run writes nothing more (ADR 0124). A
// title or description already decided on the document (accepted, rejected, filled or undone) is
// never filled again; the caller leaves out tags and fields decided there. What it may not write,
// and a write that fails (rights changed, `403 insufficient_scope` before an Owner approves
// `documents:write`, the document, tag or option gone), is left to wait as an ordinary
// suggestion: a failing write never fails the run.
import { type HandlerContext, refusalOf } from '@octabyte-io/paperstack-plugin-sdk';

import { apiValueOf, textValueOf } from './api-values.js';
import { valueKindOf } from './field-value-kinds.js';
import { formatOptionIds, optionIdsOf } from './option-ids.js';
import type { AiSettings } from './setup.js';
import type { KeptFieldValue } from './suggested-fields.js';
import type { TitleAndDescription } from './title-and-description.js';

/** A document as AI fetches it. */
export type FetchedDocument = Awaited<ReturnType<HandlerContext['api']['documents']['get']>>;

/** The kinds AI fills with one value of the answer each. */
const valueKinds = ['title', 'description'] as const;

/** A kind AI fills with one value of the answer. */
type ValueKind = (typeof valueKinds)[number];

/**
 * One Automatic fill, dated as PaperStack dated the change: a title or description with the value
 * written and the one it replaced; a tag added, by id, with its name then; or a field's value
 * written, by the field's id, in the form AI keeps it (a multi-select's options as a JSON list).
 */
export type Fill =
  | {
      readonly kind: ValueKind;
      readonly value: string;
      readonly previous: string;
      readonly filledAt: Date;
    }
  | {
      readonly kind: 'tag';
      readonly tagId: string;
      readonly value: string;
      readonly filledAt: Date;
    }
  | {
      readonly kind: 'field';
      readonly fieldId: string;
      readonly value: string;
      readonly filledAt: Date;
    };

/** What filling did: the values written, and whether the run's version was found no longer current. */
interface Filled {
  readonly fills: readonly Fill[];
  readonly late: boolean;
}

/** A tag AI may add: one of the organization's, by id, with its name. */
interface TagToFill {
  readonly tagId: string;
  readonly name: string;
}

/** A field value AI may write: for field `fieldId` of `type`, in the form AI keeps it. */
type FieldToFill = KeptFieldValue;

/**
 * The title PaperStack makes from `fileName`: the name without its extension (the last dot and what
 * follows, unless that dot starts the name), trimmed at the end; the same rule as PaperStack's own.
 */
export const titleFrom = (fileName: string) => fileName.replace(/^(.+?)\s*\.[^.]*$/u, '$1');

/** Whether `document`, as it is now, may have its `kind` filled: still a file-name title, or empty. */
const mayFill = (kind: ValueKind, document: FetchedDocument) =>
  kind === 'title'
    ? document.title === titleFrom(document.fileName)
    : document.description.trim() === '';

/** Whether `document`'s field `fieldId` is empty now: no value, or a multi-select with none picked. */
export function isEmpty(document: FetchedDocument, fieldId: string): boolean {
  const held = document.values.find((each) => each.fieldId === fieldId)?.value;
  return held === undefined || held === '' || (Array.isArray(held) && held.length === 0);
}

/** What a run fills: its document, its version, the answer, the settings it read, the values decided. */
interface FillRequest {
  readonly documentId: string;
  readonly versionId: string;
  readonly answer: TitleAndDescription;
  /** The answer's tags matched to the organization's, not on the document or decided there. */
  readonly tags?: readonly TagToFill[];
  /** The answer's field values, checked, for fields sent this run and not decided there. */
  readonly fields?: readonly FieldToFill[];
  readonly settings: AiSettings;
  /** Whether `value` of `kind` was decided on the document already: never filled again. */
  readonly decided: (kind: ValueKind, value: string) => boolean;
  /** The document as AI fetches it now; nothing when it can't. */
  readonly fetch: () => Promise<FetchedDocument | undefined>;
}

/** Thrown inside {@link fillAutomatically} to stop: the document is out of sight, or not current. */
class Stop extends Error {
  constructor(readonly late: boolean) {
    super(late ? 'The version is no longer current' : 'The document is out of sight');
  }
}

/** The `written` document's change time. */
const changedAt = (written: { readonly updatedAt: string }) => new Date(written.updatedAt);

/** Fills what `request` may, under the rules above; answers what it wrote. */
export async function fillAutomatically(
  ctx: HandlerContext,
  request: FillRequest,
): Promise<Filled> {
  const { documentId, versionId, answer, settings, decided, fetch } = request;
  const { documents } = ctx.api;
  const fills: Fill[] = [];
  /** The document as it is now, read again just before a write: a value changed meanwhile wins. */
  const current = async () => {
    const document = await fetch();
    if (document === undefined) throw new Stop(false);
    if (document.versionId !== versionId) throw new Stop(true);
    return document;
  };
  /** Does `write`, any refusal leaving its value to wait as a suggestion instead. */
  const tried = async (write: () => Promise<void>) => {
    try {
      await write();
    } catch (error) {
      if (error instanceof Stop) throw error;
    }
  };
  try {
    for (const kind of valueKinds) {
      const value = answer[kind];
      if (value === undefined || settings.features[kind] !== 'fill' || decided(kind, value))
        continue;
      const document = await current();
      if (!mayFill(kind, document) || document[kind] === value) continue;
      await tried(async () => {
        const written = await documents.update({
          path: { id: documentId },
          body: { [kind]: value },
        });
        fills.push({ kind, value, previous: document[kind], filledAt: changedAt(written) });
      });
    }
    if (settings.features.tags === 'fill') {
      for (const { tagId, name } of request.tags ?? []) {
        const document = await current();
        if (document.tags.some(({ id }) => id === tagId)) continue;
        await tried(async () => {
          const written = await documents.addTag({ path: { id: documentId, tagId } });
          fills.push({ kind: 'tag', tagId, value: name, filledAt: changedAt(written) });
        });
      }
    }
    if (settings.features.fields === 'fill') {
      for (const field of request.fields ?? []) {
        if (!valueKindOf(field.type).fillable(field.value)) continue;
        const document = await current();
        if (!isEmpty(document, field.fieldId)) continue;
        await tried(async () => {
          const fill = await writeField(ctx, documentId, field);
          if (fill !== undefined) fills.push(fill);
        });
      }
    }
  } catch (error) {
    if (!(error instanceof Stop)) throw error;
    return { fills, late: error.late };
  }
  return { fills, late: false };
}

/** Writes `field`'s value to the document as AI; answers the fill, or nothing when none was written. */
async function writeField(
  ctx: HandlerContext,
  documentId: string,
  { fieldId, type, value }: FieldToFill,
): Promise<Fill | undefined> {
  const { documents } = ctx.api;
  if (type !== 'multi_select') {
    const written = await documents.setFieldValue({
      path: { id: documentId, fieldId },
      body: { value: apiValueOf(type, value) },
    });
    const now = written.values.find((each) => each.fieldId === fieldId)?.value;
    const kept = textValueOf(now) ?? value;
    return { kind: 'field', fieldId, value: kept, filledAt: changedAt(written) };
  }
  // Only ever adding options, one at a time: one found gone is skipped, any other refusal stops.
  const added: string[] = [];
  let filledAt: Date | undefined;
  for (const optionId of optionIdsOf(value)) {
    try {
      filledAt = changedAt(
        await documents.addFieldOption({ path: { id: documentId, fieldId, optionId } }),
      );
      added.push(optionId);
    } catch (error) {
      if (refusalOf(error)?.code !== 'option_not_found') break;
    }
  }
  if (filledAt === undefined) return undefined;
  return { kind: 'field', fieldId, value: formatOptionIds(added), filledAt };
}
