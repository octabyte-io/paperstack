import { z } from 'zod';
import { ListQuery } from '../api-pattern/list-page.js';
import { atMost, oneLine, spacesTrimmed } from '../api-pattern/text-length.js';
import { TimeZone } from '../api-pattern/time-zone.js';
import {
  documentDescriptionMaxLength,
  documentNameMaxLength,
  versionChangeNoteMaxLength,
} from '../database/schema/index.js';
import { FieldValue } from '../fields/field-values.js';
import { filterConditionsMax, FilterConditions } from '@paperstack/document-rules';
import { filterPartsMax } from '@paperstack/limits';
import { FolderIdInput } from '../folders/folder-not-found.js';
import { FolderLevel } from '../sight/folder-level.js';
import { TagColor } from '../tags/tags.schemas.js';
import { DuplicateMatch } from '../uploads/uploads.schemas.js';
import { UserRef } from './user-ref.js';

/** A tag as a document carries it: enough to show its chip. */
const TagRef = z.object({ id: z.uuid(), name: z.string(), color: TagColor }).meta({ id: 'TagRef' });

/** The folder a document sits in, as a document carries it: enough to show and open it. */
const FolderRef = z.object({ id: z.uuid(), name: z.string() }).meta({ id: 'FolderRef' });

export type FolderRef = z.infer<typeof FolderRef>;

/**
 * A document with its current version's type, size and number: a list row, the upload answer and the
 * one-document answer. The title is what people see; the file name is what a download is saved as.
 */
export const Document = z
  .object({
    id: z.uuid(),
    title: z.string(),
    fileName: z.string(),
    /** Plain text; empty means none. */
    description: z.string(),
    mimeType: z.string(),
    sizeBytes: z.number().int().nonnegative(),
    /** The current version's number; 1 until a version is added. */
    versionNumber: z.number().int().positive(),
    /**
     * The current version's id: the `versionId` events name it by, so a plugin can tell whether an
     * event is about the current version. Versions are still addressed by number.
     */
    versionId: z.uuid(),
    /**
     * Where the current version's thumbnail is fetched from (cached for good), or `null` while it
     * is not made, when making it failed, or for a type that never gets one.
     */
    thumbnailUrl: z.string().nullable(),
    /** True while the current version's thumbnail is still to be made: worth asking again soon. */
    thumbnailPending: z.boolean(),
    createdAt: z.iso.datetime(),
    createdBy: UserRef,
    updatedAt: z.iso.datetime(),
    updatedBy: UserRef,
    /** The document's tags, by name ignoring case; empty when none. */
    tags: z.array(TagRef),
    /** The folder the document sits directly in; `null` means the top. */
    folder: FolderRef.nullable(),
    /** The fields filled in on the document, in the organization's field order; empty when none. */
    values: z.array(FieldValue),
    /**
     * The caller's level on the document: their level where it sits (its folder, or the Default
     * level at the top), already lowered by their role, and for a limited document also by the
     * level it names them with: what a client may offer to do with it.
     */
    level: FolderLevel,
    /**
     * Whether only its people with access, the Owner and Admins see it, rather than everyone who
     * sees its folder. Who they are is only for its managers (`GET /documents/:id/access`).
     */
    limited: z.boolean(),
    /**
     * Whether plugins can see it (ADR 0061): not limited and in no limited folder, however deep.
     * Plugin buttons and sections never show on a document plugins can't see (ADR 0111).
     */
    pluginsCanSee: z.boolean(),
  })
  .meta({ id: 'Document' });

export type Document = z.infer<typeof Document>;

/**
 * The answer to uploading a new document: the document, plus the other documents already keeping
 * a file with the same bytes (see the duplicate check), worked out from the SHA-256 storage wrote.
 * The new document is never among them, and none of them stops the upload.
 */
export const UploadedDocument = Document.extend({
  /** As the duplicate check names them; empty when the file is not a duplicate. */
  duplicateOf: z.array(DuplicateMatch),
}).meta({ id: 'UploadedDocument' });

export type UploadedDocument = z.infer<typeof UploadedDocument>;

/** One page of the documents list, newest first; `nextCursor` is `null` on the last page. */
export const DocumentPage = z
  .object({
    items: z.array(Document),
    nextCursor: z.string().nullable(),
  })
  .meta({ id: 'DocumentPage' });

export type DocumentPage = z.infer<typeof DocumentPage>;

/**
 * A list of ids, each once, in the order first sent, in lower case: uuids compare ignoring case, as
 * Postgres does, so `A` and `a` are the same id. Limits count the ids left. Not checked as uuids
 * here: a malformed id answers 404 like an unknown one, so ids can't be probed.
 */
const IdsOnce = z
  .array(z.string())
  .transform((ids) => [...new Set(ids.map((id) => id.toLowerCase()))]);

/**
 * `IdsOnce` holding at least `min` ids once repeats are dropped, and at most `max` when given; the
 * docs show those limits.
 */
export const idsOnce = ({ min = 0, max, what }: { min?: number; max?: number; what: string }) =>
  z
    .array(z.string())
    .meta({ ...(min > 0 && { minItems: min }), ...(max !== undefined && { maxItems: max }) })
    .pipe(IdsOnce)
    .pipe(
      z
        .array(z.string())
        .min(min, `Send at least one ${what}.`)
        // A refine, not `.max()`: zod's size cap would stop the whole input there, hiding the
        // input's own checks (such as the bulk tag change's limit on both lists together).
        .refine(
          (ids) => max === undefined || ids.length <= max,
          `Send at most ${String(max)} ${what}s.`,
        ),
    );

/** The most tags one documents list may filter by. */
const filterTagsMax = 10;

/** The tags a list filters by, repeated as `?tag=<id>&tag=<id>`: one or many, each counted once. */
const FilterTags = z
  .preprocess((value) => (typeof value === 'string' ? [value] : value), IdsOnce)
  .refine((ids) => ids.length <= filterTagsMax, `Send at most ${String(filterTagsMax)} tags.`);

/**
 * The documents list's paging, plus where to look: `folder` is a folder's id for the documents
 * directly in it (not in its subfolders), or `top` for those in no folder; left out, every
 * document. `tag` keeps only the documents that have every tag named, and `field` those that meet
 * every condition, with `tz` the zone date-and-time conditions judge days in. None is part of
 * the cursor: send the same ones with each page.
 */
export const DocumentListQuery = ListQuery.extend({
  folder: FolderIdInput.optional(),
  tag: FilterTags.optional(),
  field: FilterConditions.optional(),
  tz: TimeZone.optional(),
}).superRefine(({ tag = [], field = [] }, context) => {
  const message =
    field.length > filterConditionsMax
      ? `Send at most ${String(filterConditionsMax)} field conditions.`
      : field.length > 0 && tag.length + field.length > filterPartsMax
        ? `Send at most ${String(filterPartsMax)} tags and field conditions together.`
        : undefined;
  if (message) context.addIssue({ code: 'custom', path: ['field'], message });
});

export type DocumentListQuery = z.infer<typeof DocumentListQuery>;

/** Where an upload goes: `folder` is one of the organization's folders; left out, the top. */
export const UploadQuery = z.strictObject({
  folder: FolderIdInput.optional(),
});

export type UploadQuery = z.infer<typeof UploadQuery>;

/**
 * The form fields of an added version, sent before its file: an optional Change note, trimmed, at
 * most 255 characters on one line; empty means none.
 */
export const VersionFields = z.strictObject({
  changeNote: spacesTrimmed.pipe(oneLine).pipe(atMost(versionChangeNoteMaxLength)).optional(),
});

export type VersionFields = z.infer<typeof VersionFields>;

/** A title: trimmed, 1 to 255 characters, on one line. */
const Title = z
  .string()
  .trim()
  .min(1, "Title can't be empty.")
  .pipe(oneLine)
  .pipe(atMost(documentNameMaxLength));

/**
 * A file name: trimmed and NFC-normalized as at upload, 1 to 255 characters. Unlike at upload, bad
 * characters are refused, never quietly removed. The extension may change; the MIME type never does.
 */
const FileName = z
  .string()
  .trim()
  .normalize('NFC')
  .min(1, "File name can't be empty.")
  .refine((value) => !/[/\\\p{Cc}]/u.test(value), "Can't contain /, \\ or control characters.")
  .pipe(atMost(documentNameMaxLength));

/**
 * An edit of a document, or a move to another folder: only the fields sent change, and the last
 * save of each field wins. An empty edit changes nothing.
 */
export const EditDocumentInput = z.strictObject({
  title: Title.optional(),
  fileName: FileName.optional(),
  /** Plain text, kept as sent, line breaks included; empty clears it. */
  description: atMost(documentDescriptionMaxLength).optional(),
  /**
   * The folder to move the document into; `null` moves it to the top. Moving leaves updated at and
   * by as they are.
   */
  folderId: FolderIdInput.nullable().optional(),
  /**
   * With a move of a limited document: moves it even though some people on its list can't see the
   * new place, taking them off it (else `409 people_would_lose_access`).
   */
  trimAccess: z.boolean().optional(),
});

export type EditDocumentInput = z.infer<typeof EditDocumentInput>;

/**
 * A value for one field on a document: text whatever the field's type (a number as plain decimal
 * text, a date as `2026-03-12`, a link as a web address; empty once trimmed clears it), for a user
 * field a list of user ids in the order to keep (empty clears it), or `true` / `false` for a yes/no
 * field (cleared only with `DELETE`). Any JSON is taken here so that the field's type says what is
 * accepted, and a value of the wrong kind gets that type's own message.
 */
export const SetValueInput = z.strictObject({
  value: z
    .unknown()
    .refine((sent) => sent !== undefined, 'Required.')
    .meta({
      anyOf: [
        { type: 'string' },
        { type: 'array', items: { type: 'string' } },
        { type: 'boolean' },
      ],
      description:
        'Text for a text, number, date, date and time or link field (a number as plain decimal text, `1234.50`; a date as `YYYY-MM-DD`, `2026-03-12`; a date and time as an ISO moment with its zone, `2026-03-12T10:30+01:00`, answered in UTC; a link as a web address, `acme.com` saves `https://acme.com`), a list of user ids for a user field, or `true` / `false` for a yes/no field.',
    }),
});

export type SetValueInput = z.infer<typeof SetValueInput>;

/** The most documents one bulk tag change may touch: the largest page of the documents list. */
const bulkDocumentsMax = 100;

/** The most tags one bulk tag change may add and remove together. */
const bulkTagsMax = 50;

const TagIds = idsOnce({ max: bulkTagsMax, what: 'tag' }).optional();

/**
 * Tags to add to and take off many documents at once, by id. At least one tag, and never the same
 * tag both ways; repeated ids are fine and count once, before the limits.
 */
export const BulkTagInput = z
  .strictObject({
    documentIds: idsOnce({ min: 1, max: bulkDocumentsMax, what: 'document' }),
    add: TagIds,
    remove: TagIds,
  })
  .superRefine(({ add = [], remove = [] }, context) => {
    if (add.length === 0 && remove.length === 0) {
      context.addIssue({ code: 'custom', path: ['add'], message: 'Send a tag to add or remove.' });
    }
    if (new Set([...add, ...remove]).size > bulkTagsMax) {
      context.addIssue({
        code: 'custom',
        path: ['remove'],
        message: `Send at most ${String(bulkTagsMax)} tags in all.`,
      });
    }
    if (add.some((id) => remove.includes(id))) {
      context.addIssue({
        code: 'custom',
        path: ['remove'],
        message: "A tag can't be both added and removed.",
      });
    }
  });

export type BulkTagInput = z.infer<typeof BulkTagInput>;

/** The documents a bulk tag change touched, in full, in the order their ids were sent. */
export const TaggedDocuments = z
  .object({ items: z.array(Document) })
  .meta({ id: 'TaggedDocuments' });

export type TaggedDocuments = z.infer<typeof TaggedDocuments>;
