// The plugin calls a manifest may list (`calls`, ADR 0086), as a Zod schema: the manifest check
// reads the list with it, and the published JSON Schema is made from it. A call is code the
// plugin's buttons and sections run at once for one person, whom PaperStack checks first against
// the one action the call needs.
import { z } from 'zod';

import { type Action, actions } from '../roles.js';
import { key, keyedList, listProblems, textOf } from './list-entries.js';

const kindMessage = '"kind" must be "read" or "change"';

const label = textOf('label', 40).describe(
  'What the call is called, such as in the audit log, at most 40 characters.',
);

const where = z
  .enum(['document', 'settings'], { error: '"where" must be "document" or "settings"' })
  .describe(
    'Where the call runs: on one document (the default), or from the plugin’s settings section, with no document.',
  )
  .optional();

const needs = (what: string) =>
  z
    .enum(actions, { error: '"needs" must be one PaperStack action, such as documents.edit' })
    .describe(what)
    .optional();

/**
 * Refuses a call naming an action other than the one its kind and place allow: a settings call
 * always needs plugins.manage (ADR 0109), a read call on a document documents.view.
 */
const onlyAllowedNeeds = (
  call: { kind: 'read' | 'change'; where?: 'document' | 'settings' | undefined; needs?: Action },
  context: z.RefinementCtx,
) => {
  const only =
    call.where === 'settings'
      ? { action: 'plugins.manage', what: 'a settings call' }
      : call.kind === 'read'
        ? { action: 'documents.view', what: 'a read call' }
        : undefined;
  if (only && call.needs !== undefined && call.needs !== only.action)
    context.addIssue({
      code: 'custom',
      message: `${only.what} needs ${only.action}, so "needs" may only name that`,
      path: ['needs'],
    });
};

/** The JSON Schema form of {@link onlyAllowedNeeds}, for a call of kind `kind`. */
const allowedNeedsJSON = (kind: 'read' | 'change') => ({
  if: { properties: { where: { const: 'settings' } }, required: ['where'] },
  then: { properties: { needs: { const: 'plugins.manage' } } },
  ...(kind === 'read' && { else: { properties: { needs: { const: 'documents.view' } } } }),
});

const readCall = z
  .strictObject({
    key: key('call'),
    label,
    where,
    kind: z.literal('read', { error: kindMessage }).describe('A read call only reads.'),
    needs: needs(
      'A read call always needs documents.view, and a settings call plugins.manage; it may be left out.',
    ),
  })
  .superRefine(onlyAllowedNeeds)
  .meta(allowedNeedsJSON('read'));

const changeCall = z
  .strictObject({
    key: key('call'),
    label,
    where,
    kind: z.literal('change', { error: kindMessage }).describe('A change call may change things.'),
    needs: needs(
      'The one PaperStack action a person must hold to run it; documents.edit when left out. A settings call always needs plugins.manage.',
    ),
  })
  .superRefine(onlyAllowedNeeds)
  .meta(allowedNeedsJSON('change'));

/**
 * The folder level a person needs on the document for each kind of call (and of the buttons and
 * sections that run one): View to read, Edit to change.
 */
export const callLevels = { read: 'view', change: 'edit' } as const;

/** One plugin call as a manifest lists it, with the action it needs filled in. */
export interface PluginCall {
  readonly key: string;
  readonly label: string;
  readonly kind: 'read' | 'change';
  /** Where it runs: on one document, or from the plugin's settings section with no document. */
  readonly where: 'document' | 'settings';
  /** The one PaperStack action a person's role must hold to run it. */
  readonly needs: Action;
}

const call = z
  .discriminatedUnion('kind', [readCall, changeCall], { error: kindMessage })
  .transform((written): PluginCall => ({
    ...written,
    where: written.where ?? 'document',
    needs:
      written.needs ??
      (written.where === 'settings'
        ? 'plugins.manage'
        : written.kind === 'read'
          ? 'documents.view'
          : 'documents.edit'),
  }));

export const pluginCallsSchema = keyedList(call, 'call').describe(
  'The calls the plugin’s buttons and sections run, each given its code in definePlugin({ calls }).',
);

/** The problems with a calls list, each naming its call; none when the list is good. */
export const callsProblems = (list: unknown): string[] =>
  listProblems(pluginCallsSchema, 'Call', list);

/** A good calls list with the action each call needs filled in. */
export const readCalls = (list: unknown): PluginCall[] => pluginCallsSchema.parse(list);
