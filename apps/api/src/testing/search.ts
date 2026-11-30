import { valueCalls } from './fields.js';
import { putFailedFileText, putFileText } from './file-texts.js';
import { queryTestDatabase } from './postgres.js';

/** A search answer as the search tests read it. */
export interface SearchAnswer {
  status: number;
  body: {
    items?: ({ id: string } & Record<string, unknown>)[];
    nextCursor?: string | null;
    words?: Record<string, unknown>[];
    code?: string;
    detail?: string;
    problems?: Record<string, unknown>[];
    errors?: { field: string; message: string }[];
  };
}

/** What a document added for a search test is called; the file name is the title plus `.pdf` unless given. */
export interface Names {
  title: string;
  fileName?: string;
  description?: string;
  /** When it was added (a Postgres timestamp), `2026-10-01T09:00:00Z` unless given. */
  createdAt?: string;
  /** The stored type of its version 1, `application/pdf` unless given. */
  mimeType?: string;
}

/**
 * The calls search tests make: documents with given names straight into the database (for the
 * owner, or `to`), and `GET /api/v1/search` over HTTP as the harness's owner (or `cookie`).
 */
export function searchCalls(harness: {
  url: string;
  cookie: string;
  databaseUrl: string;
  owner: { organizationId: string; userId: string };
}) {
  /** The id and stored type of version `number` of a document. */
  const versionOf = async (documentId: string, number: number) => {
    const [row] = await queryTestDatabase(
      harness.databaseUrl,
      `select id::text, mime_type from document_versions
       where document_id = $1 and version_number = $2`,
      [documentId, number],
    );
    if (row === undefined) throw new Error(`No version ${String(number)} of ${documentId}`);
    return { id: String(row.id), mimeType: String(row.mime_type) };
  };

  const values = valueCalls(harness);

  /** Adds each document with a 1 KB version 1, in one statement, answering ids in order. */
  const addAll = async (all: readonly Names[], to = harness.owner): Promise<string[]> => {
    const filled = all.map((names) => ({
      title: names.title,
      fileName: names.fileName ?? `${names.title}.pdf`,
      description: names.description ?? '',
      createdAt: names.createdAt ?? '2026-10-01T09:00:00Z',
      mimeType: names.mimeType ?? 'application/pdf',
    }));
    const column = (key: keyof (typeof filled)[number]) => filled.map((names) => names[key]);
    const rows = await queryTestDatabase(
      harness.databaseUrl,
      `with given as materialized (
         select gen_random_uuid() as id, given.*
         from unnest($3::text[], $4::text[], $5::text[], $6::timestamptz[], $7::text[])
              with ordinality as given(title, file_name, description, created_at, mime_type, n)
       ), added as (
         insert into documents (id, organization_id, title, file_name, description, created_by,
                                created_at, updated_by, updated_at)
         select id, $1, title, file_name, description, $2, created_at, $2, created_at
         from given
       ), versions as (
         insert into document_versions (document_id, organization_id, version_number, file_name,
                                        storage_key, mime_type, size_bytes, sha256, created_by,
                                        created_at)
         select id, $1, 1, file_name, id::text, mime_type, 1024, '${'a'.repeat(64)}', $2,
                created_at
         from given
       )
       select id::text from given order by n`,
      [
        to.organizationId,
        to.userId,
        column('title'),
        column('fileName'),
        column('description'),
        column('createdAt'),
        column('mimeType'),
      ],
    );
    return rows.map((row) => String(row.id));
  };

  return {
    /**
     * Makes a field of `type` (for the owner) through the api, with any more `settings` (such as
     * `allowMultiple`), and answers its id.
     */
    field: (name: string, type: string, settings?: object): Promise<string> =>
      values.addField(name, type, settings),

    /** Adds an option to a select or multi-select field through the api, and answers its id. */
    option: (fieldId: string, name: string): Promise<string> => values.addOption(fieldId, name),

    /** Ticks options of a multi-select field on a document through the api. */
    async tick(documentId: string, fieldId: string, ...optionIds: string[]): Promise<void> {
      for (const optionId of optionIds) {
        const { status } = await values.tick('PUT', documentId, fieldId, optionId);
        if (status !== 200) throw new Error(`Ticking ${optionId} answered ${String(status)}`);
      }
    },

    /** Sets a field's value on a document through the api, refusing anything but `200`. */
    async setValue(documentId: string, fieldId: string, value: unknown): Promise<void> {
      const { status } = await values.set(documentId, fieldId, value);
      if (status !== 200)
        throw new Error(`Setting ${JSON.stringify(value)} answered ${String(status)}`);
    },

    /**
     * Adds one document with a 1 KB version 1 (a PDF unless `mimeType` says otherwise) under its
     * file name, and answers its id.
     */
    async add(names: Names, to = harness.owner): Promise<string> {
      const [id] = await addAll([names], to);
      return String(id);
    },

    /**
     * Adds documents as `add` does, all in one statement on one connection (quick for paging
     * tests that need many), and answers their ids in the order given.
     */
    addAll,

    /** Adds a 1 KB version of the stored type `mimeType` on top of a document's versions. */
    async addVersion(documentId: string, mimeType: string): Promise<void> {
      await queryTestDatabase(
        harness.databaseUrl,
        `insert into document_versions (document_id, organization_id, version_number, file_name,
                                        storage_key, mime_type, size_bytes, sha256, created_by)
         select document_id, organization_id, version_number + 1, file_name,
                gen_random_uuid()::text, $2, 1024, sha256, created_by
         from document_versions where document_id = $1
         order by version_number desc limit 1`,
        [documentId, mimeType],
      );
    },

    /** Adds the tag `name` (for the owner, or `to`) on `documentIds`, and answers its id. */
    async tag(name: string, documentIds: readonly string[], to = harness.owner): Promise<string> {
      const [row] = await queryTestDatabase(
        harness.databaseUrl,
        `with added as (
           insert into tags (organization_id, name, color, created_by)
           values ($1, $2, 'gray', $3) returning id
         ), linked as (
           insert into document_tags (document_id, tag_id)
           select document_id, added.id from added, unnest($4::uuid[]) as document_id
         )
         select id::text from added`,
        [to.organizationId, name, to.userId, documentIds],
      );
      return String(row?.id);
    },

    /**
     * Saves `text` as the file text of a document's version `number` (its first unless given),
     * read as the version's stored type, through the same code the worker saves with.
     */
    async putText(documentId: string, text: string, number = 1): Promise<void> {
      const version = await versionOf(documentId, number);
      await putFileText(harness.databaseUrl, version.id, text, version.mimeType);
    },

    /** Saves that reading a document's version `number` (its first unless given) failed for good. */
    async putFailedText(documentId: string, number = 1): Promise<void> {
      await putFailedFileText(harness.databaseUrl, (await versionOf(documentId, number)).id);
    },

    /** `GET /api/v1/search` with `query` (the raw query string, without `?`). */
    async search(query: string, cookie = harness.cookie): Promise<SearchAnswer> {
      const response = await fetch(`${harness.url}/api/v1/search?${query}`, {
        headers: { cookie },
      });
      return { status: response.status, body: (await response.json()) as SearchAnswer['body'] };
    },

    /** The ids `GET /api/v1/search?q=<words>` finds on its first page, refusing anything but `200`. */
    async find(words: string): Promise<string[]> {
      const { status, body } = await this.search(`q=${encodeURIComponent(words)}&limit=100`);
      if (status !== 200) throw new Error(`Searching ${words} answered ${String(status)}`);
      return (body.items ?? []).map((item) => item.id);
    },
  };
}
