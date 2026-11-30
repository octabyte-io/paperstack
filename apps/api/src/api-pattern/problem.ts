import { z } from 'zod';
import { UserRef } from '../documents/user-ref.js';
import { Field, FieldOption } from '../fields/fields.schemas.js';
import { Folder } from '../folders/folders.schemas.js';
import { PluginDependent, UnmetPluginNeed } from '../plugins/plugin-needs.schemas.js';
import { mailSendReasons } from '../mail/mail-send-reason.js';
import { SearchWordProblem } from '@paperstack/document-rules';
import { Tag } from '../tags/tags.schemas.js';
import { type ErrorCode, type ErrorStatus, errorCodeNames } from './error-codes.js';

/** One bad input field: its dotted name (`email`, `owner.email`) and what is wrong with it. */
const FieldError = z.object({ field: z.string(), message: z.string() });

/**
 * A limited document a move would take people off: who, for a mover with Manage access on it, or
 * only that someone would, for anyone else (see the ADR on a document's access only narrowing its
 * folder's).
 */
const LosingDocument = z
  .union([
    z.object({ id: z.uuid(), title: z.string(), people: z.array(UserRef) }),
    z.object({ id: z.uuid(), title: z.string(), someone: z.literal(true) }),
  ])
  .meta({ id: 'LosingDocument' });

export type LosingDocument = z.infer<typeof LosingDocument>;

/** Every api error body: RFC 9457 problem details plus a stable `code`. */
export const Problem = z
  .object({
    type: z.string(),
    title: z.string(),
    status: z.number().int(),
    detail: z.string(),
    /** A stable name to branch on, from the error code list. */
    code: z.enum(errorCodeNames),
    errors: z.array(FieldError).optional(),
    /** With `file_too_large`: the largest file one upload may hold, in bytes. */
    maxSizeBytes: z.number().int().optional(),
    /** With `email_send_failed`: why the mail server didn't take the email, in a stable word. */
    reason: z.enum(mailSendReasons).optional(),
    /** With `file_type_not_allowed`: the MIME type the file's bytes showed, or `null` when unknown. */
    detectedType: z.string().nullable().optional(),
    /** With `folder_name_taken`: the folder already holding that name in that place. */
    folder: Folder.optional(),
    /** With `tag_name_taken`: the tag that already has the name, to use instead. */
    tag: Tag.optional(),
    /** With `field_name_taken`: the field that already has the name, to use instead. */
    field: Field.optional(),
    /** With `option_name_taken`: the field's option that already has the name, to use instead. */
    option: FieldOption.optional(),
    /** With `document_not_found` and `too_many_tags` from a bulk tag change: the documents at fault. */
    documentIds: z.array(z.string()).optional(),
    /** With `field_has_multiple_people`: the documents holding more than one user in the field. */
    documentCount: z.number().int().optional(),
    /** With `tag_not_found` from a bulk tag change or a filtered list: every tag id not found. */
    tagIds: z.array(z.string()).optional(),
    /** With `user_deactivated`: the user who can't be newly added to a user field. */
    user: UserRef.optional(),
    /** With `field_not_found` from a filtered list: every field id not found. */
    fieldIds: z.array(z.string()).optional(),
    /** With `user_not_found` from a filtered list: every user id not found. */
    userIds: z.array(z.string()).optional(),
    /** With `option_not_found` from a filtered list: every option id not of its field. */
    optionIds: z.array(z.string()).optional(),
    /** With `search_words_not_understood`: every search word not understood, in the order typed. */
    problems: z.array(SearchWordProblem).optional(),
    /** With `people_would_lose_access`: each limited document the mover sees that would lose people. */
    losingAccess: z.array(LosingDocument).optional(),
    /** With `plugin_needs_settings`: the key of each required plugin setting that is empty. */
    settings: z.array(z.string()).optional(),
    /** With `plugin_needs_plugins`: each plugin it needs that isn't running here now, and why. */
    needs: z.array(UnmetPluginNeed).optional(),
    /**
     * With `plugin_has_dependents`: each installed plugin that needs it, on or off. With
     * `plugin_is_needed`: each running plugin that turning it off would hold off, down the whole
     * chain of needs, nearest first.
     */
    dependents: z.array(PluginDependent).optional(),
    /** With `delivery_plugin_off`: the plugin whose failed delivery can't be retried, and why. */
    plugin: z
      .object({
        name: z.string(),
        displayName: z.string(),
        /** `off` while it is turned off or not installed; `held_off` while something holds it off. */
        standing: z.enum(['off', 'held_off']),
      })
      .meta({ id: 'StoppedPlugin' })
      .optional(),
    /**
     * With `internal_error`: the id of the request, found on each of its lines in the api's log, for
     * the person to quote to whoever runs the server.
     */
    requestId: z.string().optional(),
  })
  .meta({ id: 'Problem' });

export type Problem = z.infer<typeof Problem>;

/** The OpenAPI content of a problem answer, for declaring an endpoint's error responses. */
export const problemContent = {
  'application/problem+json': { schema: { $ref: '#/components/schemas/Problem' } },
};
export type FieldError = z.infer<typeof FieldError>;

/** The members of the body some codes carry beyond status, code and detail. */
type ProblemMembers = Pick<
  Problem,
  | 'maxSizeBytes'
  | 'reason'
  | 'detectedType'
  | 'folder'
  | 'tag'
  | 'field'
  | 'option'
  | 'documentIds'
  | 'tagIds'
  | 'fieldIds'
  | 'userIds'
  | 'optionIds'
  | 'documentCount'
  | 'user'
  | 'problems'
  | 'losingAccess'
  | 'settings'
  | 'needs'
  | 'dependents'
  | 'plugin'
>;

/** What some problems carry beyond status, code and detail. */
interface ProblemOptions {
  /** With `validation_failed`: every bad field. */
  errors?: FieldError[];
  /** Extra response headers, such as `retry-after`. */
  headers?: Record<string, string>;
  /** Extra members of the body some codes carry, such as `maxSizeBytes` or `reason`. */
  members?: ProblemMembers;
}

/**
 * Thrown by features to answer with a problem: an HTTP status, a stable `code` clients can
 * branch on, and a short human-friendly `detail` web may show as-is.
 */
export class ProblemException<C extends ErrorCode = ErrorCode> extends Error {
  readonly errors?: FieldError[];
  readonly headers: Record<string, string>;
  readonly members: ProblemMembers;

  /** `code` must be in the error code list, and `status` its listed status. */
  constructor(
    readonly status: ErrorStatus<C>,
    readonly code: C,
    readonly detail: string,
    options: ProblemOptions = {},
  ) {
    super(detail);
    this.name = 'ProblemException';
    this.errors = options.errors;
    this.headers = options.headers ?? {};
    this.members = options.members ?? {};
  }
}
