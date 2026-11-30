import { z } from 'zod';
import {
  exportOrigins,
  exportScopes,
  exportStates,
  exportVersionChoices,
} from '../database/schema/index.js';
import { idsOnce } from '../documents/documents.schemas.js';
import { FolderIdInput } from '../folders/folder-not-found.js';

/**
 * One export as its starter sees it: what it covers, how far it got and, once ready, its ZIP. The
 * counts are worked out when it is started; `documentsDone` and `bytesWritten` move while it is
 * `running`, saved about once a second.
 */
export const Export = z
  .object({
    id: z.uuid(),
    state: z.enum(exportStates),
    /** `web` for the web and access tokens, `command_line` for `paperstack export`. */
    origin: z.enum(exportOrigins),
    scope: z.enum(exportScopes),
    /** What is exported, named as it was when it was started: the folder's or the organization's name, or `Selection`. */
    scopeName: z.string(),
    /** The folder a folder export starts with; `null` for other scopes or once the folder is deleted. */
    folderId: z.uuid().nullable(),
    versions: z.enum(exportVersionChoices),
    /** How many documents go in. */
    documentCount: z.number().int().nonnegative(),
    /** How many are left out, because the caller may only view them (listed in `left out.csv`). */
    leftOutCount: z.number().int().nonnegative(),
    documentsDone: z.number().int().nonnegative(),
    bytesWritten: z.number().int().nonnegative(),
    /** The ZIP's name, once it is being built. */
    fileName: z.string().nullable(),
    /** The finished ZIP's size in bytes. */
    sizeBytes: z.number().int().nonnegative().nullable(),
    /** Why a failed export failed, in a few words. */
    problem: z.string().nullable(),
    /** The frozen moment the ZIP was built from. */
    asOf: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    readyAt: z.iso.datetime().nullable(),
    keepUntil: z.iso.datetime().nullable(),
    finishedAt: z.iso.datetime().nullable(),
  })
  .meta({ id: 'Export' });

export type Export = z.infer<typeof Export>;

/** One page of the caller's own exports, newest first; `nextCursor` is `null` on the last page. */
export const ExportPage = z
  .object({ items: z.array(Export), nextCursor: z.string().nullable() })
  .meta({ id: 'ExportPage' });

export type ExportPage = z.infer<typeof ExportPage>;

const Versions = z
  .enum(exportVersionChoices)
  .describe(
    'Which versions go in: `all` puts older versions beside each current file as `<Title> (version N).<ext>`; `current` only each current file.',
  );

const FolderCover = { scope: z.literal('folder'), folderId: FolderIdInput };
const SelectionCover = {
  scope: z.literal('selection'),
  documentIds: idsOnce({ min: 1, what: 'document' }).describe(
    "The selected documents, as many as the request body holds (`413 request_too_large` past it). Documents in the trash, and ids you can't see or that don't exist, are treated as not there.",
  ),
};
const OrganizationCover = { scope: z.literal('organization') };

/**
 * Starting an export of one of three scopes: one folder with every folder inside it the caller
 * can see (`folder`), chosen documents each with its full folder path (`selection`), or the whole
 * organization (`organization`, Owner and Admin only); with every version or only current ones.
 */
export const StartExportInput = z
  .discriminatedUnion('scope', [
    z.strictObject({ ...FolderCover, versions: Versions }),
    z.strictObject({ ...SelectionCover, versions: Versions }),
    z.strictObject({ ...OrganizationCover, versions: Versions }),
  ])
  .meta({ id: 'StartExportInput' });

export type StartExportInput = z.infer<typeof StartExportInput>;

/** What an export would cover, as a start names it, without the version choice. */
export const PreviewExportInput = z
  .discriminatedUnion('scope', [
    z.strictObject(FolderCover),
    z.strictObject(SelectionCover),
    z.strictObject(OrganizationCover),
  ])
  .meta({ id: 'PreviewExportInput' });

export type PreviewExportInput = z.infer<typeof PreviewExportInput>;

/** The refusals a start may answer because of the caller's other exports or what they may do. */
export const exportStartRefusals = [
  'export_in_progress',
  'too_many_ready_exports',
  'nothing_to_export',
] as const;

/**
 * What an export of a scope would hold if it were started now, for the Export dialog: how many
 * documents go in and are left out, its rough size for each version choice, and why a start
 * would be refused, if it would.
 */
export const ExportPreview = z
  .object({
    /** How many documents would go in. */
    documentCount: z.number().int().nonnegative(),
    /** How many would be left out, because the caller may only view them. */
    leftOutCount: z.number().int().nonnegative(),
    /**
     * Roughly how big the ZIP would be, in bytes, from the stored file sizes of what goes in: with
     * `all` versions, or only `current` ones. Never exact: the ZIP adds a little.
     */
    roughSizeBytes: z.object({
      all: z.number().int().nonnegative(),
      current: z.number().int().nonnegative(),
    }),
    /**
     * Why starting it now would be refused, with the start's own `code` and `detail`: an export
     * of yours already waiting or being built, 5 ready exports kept, or nothing to export (every
     * document View-only); `null` when it may start.
     */
    refusal: z.object({ code: z.enum(exportStartRefusals), detail: z.string() }).nullable(),
    /**
     * Whether an email will tell the starter once it is ready or has failed: email is set up on
     * the server. The Export dialog says so only then.
     */
    emailsWhenDone: z.boolean(),
  })
  .meta({ id: 'ExportPreview' });

export type ExportPreview = z.infer<typeof ExportPreview>;
