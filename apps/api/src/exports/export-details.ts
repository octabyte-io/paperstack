import { asc, eq, inArray, sql } from 'drizzle-orm';
import type { Queryable } from '../database/database.js';
import {
  documents,
  documentSelectValues,
  documentVersions,
  documentTags,
  documentUserValues,
  documentYesNoValues,
  type FieldType,
  fieldOptions,
  fields,
  type exportScopes,
  type TagColor,
  tags,
  users,
} from '../database/schema/index.js';
import { everyValue } from '../fields/field-values.js';
import type { ExportPicture } from './export-picture.js';

// The details of an export's documents beside its frozen picture (ADR 0142): what the metadata
// files say of the export (who started it, the organization's tags and fields), of each document
// (its file name, description, tags, values, who uploaded it and when) and of each version (its
// Change note, what it was restored from, who uploaded it and when), read through the same
// snapshot as the picture, for the documents the picture already holds through the person's Sight
// only. The preview of an export never needs them, so they are read apart.

/** A person as the metadata files name them: by name, and by email for tools. */
interface DetailPerson {
  name: string;
  email: string;
}

/** A tag or an option, by name, with its color. */
interface Colored {
  name: string;
  color: TagColor;
}

/** One field of the organization, in the organization's order, with its options in their order. */
export interface DetailField {
  id: string;
  name: string;
  type: FieldType;
  /** Its options, for a select or multi-select field; none for any other type. */
  options: Colored[];
}

/**
 * A document's value for one field: text as saved (a number's exact decimal, a date as
 * `YYYY-MM-DD`, a date and time in UTC as `2026-03-12T09:30:00.000Z`, a link's address), a yes/no
 * answer, the names of the options chosen (in the field's option order), or the users chosen (in
 * stored order).
 */
export type DetailValue = string | boolean | readonly string[] | readonly DetailPerson[];

/** What the metadata files say of one document. */
export interface DocumentDetails {
  /** What a download of it is saved as. */
  fileName: string;
  description: string;
  /** Its tags' names, in the tag list's order (name ignoring case). */
  tags: string[];
  /** Its values, by field id; a field not filled in has none. */
  values: Map<string, DetailValue>;
  /** The name of who uploaded it. */
  uploadedBy: string;
  uploadedAt: Date;
  changedAt: Date;
}

/** What the metadata files say of one version. */
export interface VersionDetails {
  /** What changed, one line; empty means none. */
  changeNote: string;
  /** The number of the older version whose file it is a copy of; `null` for an uploaded file. */
  restoredFrom: number | null;
  uploadedBy: DetailPerson;
  uploadedAt: Date;
}

/** Which export the details are read for: where, what it covers, and who started it when. */
export interface DetailedExport {
  organizationId: string;
  scope: (typeof exportScopes)[number];
  /** The id of the user who started it. */
  startedBy: string;
  startedAt: Date;
}

/**
 * The export (who started it, by name and email), the organization's tags and fields, and the
 * details of each document and version of the picture, by id.
 */
interface ExportDetails {
  export: Omit<DetailedExport, 'organizationId' | 'startedBy'> & { startedBy: DetailPerson };
  tags: Colored[];
  fields: DetailField[];
  documents: Map<string, DocumentDetails>;
  versions: Map<string, VersionDetails>;
}

/** A frozen picture with its documents' details, read through the same snapshot. */
export type DetailedPicture = ExportPicture & { details: ExportDetails };

/** Most ids in one `in (...)` list, well below Postgres's limit of 65,535 parameters. */
const idsPerRead = 1000;

/** `read` for each slice of `ids` short enough for one `in (...)` list, all rows together. */
async function inSlices<Row>(
  ids: readonly string[],
  read: (slice: string[]) => Promise<Row[]>,
): Promise<Row[]> {
  const rows: Row[] = [];
  for (let at = 0; at < ids.length; at += idsPerRead) {
    rows.push(...(await read(ids.slice(at, at + idsPerRead))));
  }
  return rows;
}

/** Adds `part` to the list `key` holds in `lists`. */
function addTo<Key, Part>(lists: Map<Key, Part[]>, key: Key, part: Part) {
  const list = lists.get(key);
  if (list) list.push(part);
  else lists.set(key, [part]);
}

/** Each document's values of every type, by document id then field id. */
async function valuesOf(
  db: Queryable,
  documentIds: readonly string[],
): Promise<Map<string, Map<string, DetailValue>>> {
  const byDocument = new Map<string, Map<string, DetailValue>>();
  const set = (documentId: string, fieldId: string, value: DetailValue) => {
    const values = byDocument.get(documentId) ?? new Map<string, DetailValue>();
    values.set(fieldId, value);
    byDocument.set(documentId, values);
  };
  const texts = await inSlices(documentIds, async (slice) => {
    const { rows } = await db.execute<{ document_id: string; field_id: string; value: string }>(
      sql`select valued.document_id, valued.field_id, valued.value from ${everyValue} as valued
          where ${inArray(sql`valued.document_id`, slice)}`,
    );
    return rows;
  });
  for (const row of texts) set(row.document_id, row.field_id, row.value);
  const answers = await inSlices(documentIds, (slice) =>
    db
      .select({
        documentId: documentYesNoValues.documentId,
        fieldId: documentYesNoValues.fieldId,
        value: documentYesNoValues.value,
      })
      .from(documentYesNoValues)
      .where(inArray(documentYesNoValues.documentId, slice)),
  );
  for (const row of answers) set(row.documentId, row.fieldId, row.value);
  // Users in stored order, options in the field's option order, each value one list.
  const people = await inSlices(documentIds, (slice) =>
    db
      .select({
        documentId: documentUserValues.documentId,
        fieldId: documentUserValues.fieldId,
        name: users.name,
        email: users.email,
      })
      .from(documentUserValues)
      .innerJoin(users, eq(users.id, documentUserValues.userId))
      .where(inArray(documentUserValues.documentId, slice))
      .orderBy(documentUserValues.position),
  );
  const options = await inSlices(documentIds, (slice) =>
    db
      .select({
        documentId: documentSelectValues.documentId,
        fieldId: documentSelectValues.fieldId,
        name: fieldOptions.name,
      })
      .from(documentSelectValues)
      .innerJoin(fieldOptions, eq(fieldOptions.id, documentSelectValues.optionId))
      .where(inArray(documentSelectValues.documentId, slice))
      .orderBy(fieldOptions.position, fieldOptions.id),
  );
  const chosenPeople = new Map<string, DetailPerson[]>();
  for (const { documentId, fieldId, name, email } of people) {
    addTo(chosenPeople, `${documentId} ${fieldId}`, { name, email });
  }
  const chosenOptions = new Map<string, string[]>();
  for (const { documentId, fieldId, name } of options) {
    addTo(chosenOptions, `${documentId} ${fieldId}`, name);
  }
  for (const [key, list] of [...chosenPeople, ...chosenOptions]) {
    const [documentId = '', fieldId = ''] = key.split(' ');
    set(documentId, fieldId, list);
  }
  return byDocument;
}

/** Each document's tag names, in the tag list's order. */
async function tagsOf(db: Queryable, documentIds: readonly string[]) {
  const rows = await inSlices(documentIds, (slice) =>
    db
      .select({ documentId: documentTags.documentId, name: tags.name })
      .from(documentTags)
      .innerJoin(tags, eq(tags.id, documentTags.tagId))
      .where(inArray(documentTags.documentId, slice))
      .orderBy(sql`lower(${tags.name})`, asc(tags.id)),
  );
  const byDocument = new Map<string, string[]>();
  for (const row of rows) addTo(byDocument, row.documentId, row.name);
  return byDocument;
}

/** The organization's fields in its order, each with its options in their order. */
async function fieldsOf(db: Queryable, organizationId: string): Promise<DetailField[]> {
  const organizationFields = await db
    .select({ id: fields.id, name: fields.name, type: fields.type })
    .from(fields)
    .where(eq(fields.organizationId, organizationId))
    .orderBy(asc(fields.position), asc(fields.id));
  const options = await db
    .select({ fieldId: fieldOptions.fieldId, name: fieldOptions.name, color: fieldOptions.color })
    .from(fieldOptions)
    .innerJoin(fields, eq(fields.id, fieldOptions.fieldId))
    .where(eq(fields.organizationId, organizationId))
    .orderBy(asc(fieldOptions.position), asc(fieldOptions.id));
  const byField = Map.groupBy(options, ({ fieldId }) => fieldId);
  return organizationFields.map((field) => ({
    ...field,
    options: (byField.get(field.id) ?? []).map(({ name, color }) => ({ name, color })),
  }));
}

/** The details of each of `versionIds`, by version id. */
async function versionsOf(
  db: Queryable,
  versionIds: readonly string[],
): Promise<Map<string, VersionDetails>> {
  const rows = await inSlices(versionIds, (slice) =>
    db
      .select({
        id: documentVersions.id,
        changeNote: documentVersions.changeNote,
        restoredFrom: documentVersions.restoredFrom,
        name: users.name,
        email: users.email,
        uploadedAt: documentVersions.createdAt,
      })
      .from(documentVersions)
      .innerJoin(users, eq(users.id, documentVersions.createdBy))
      .where(inArray(documentVersions.id, slice)),
  );
  return new Map(
    rows.map(({ id, name, email, ...row }) => [id, { ...row, uploadedBy: { name, email } }]),
  );
}

/**
 * Reads, through `db` (the same snapshot the picture was read through), who started `exported`,
 * its organization's tags and fields, and the details of `picture`'s documents and versions, and
 * answers the picture with them.
 */
export async function withDetails(
  db: Queryable,
  exported: DetailedExport,
  picture: ExportPicture,
): Promise<DetailedPicture> {
  const { organizationId, startedBy, ...about } = exported;
  const documentIds = picture.documents.map(({ id }) => id);
  const [starter] = await db
    .select({ name: users.name, email: users.email })
    .from(users)
    .where(eq(users.id, startedBy));
  if (!starter) throw new Error('The person who started the export is gone.');
  const organizationTags = await db
    .select({ name: tags.name, color: tags.color })
    .from(tags)
    .where(eq(tags.organizationId, organizationId))
    .orderBy(sql`lower(${tags.name})`, asc(tags.id));
  const rows = await inSlices(documentIds, (slice) =>
    db
      .select({
        id: documents.id,
        fileName: documents.fileName,
        description: documents.description,
        uploadedBy: users.name,
        uploadedAt: documents.createdAt,
        changedAt: documents.updatedAt,
      })
      .from(documents)
      .innerJoin(users, eq(users.id, documents.createdBy))
      .where(inArray(documents.id, slice)),
  );
  const values = await valuesOf(db, documentIds);
  const tagNames = await tagsOf(db, documentIds);
  return {
    ...picture,
    details: {
      export: { ...about, startedBy: starter },
      tags: organizationTags,
      fields: await fieldsOf(db, organizationId),
      documents: new Map(
        rows.map(({ id, ...row }) => [
          id,
          {
            ...row,
            tags: tagNames.get(id) ?? [],
            values: values.get(id) ?? new Map<string, DetailValue>(),
          },
        ]),
      ),
      versions: await versionsOf(
        db,
        picture.documents.flatMap((document) => document.versions.map(({ id }) => id)),
      ),
    },
  };
}
