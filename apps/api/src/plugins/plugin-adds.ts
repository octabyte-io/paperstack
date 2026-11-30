import { type PluginManifest } from '@octabyte-io/paperstack-plugin-sdk/manifest';
import { levelOfNeeds } from '@octabyte-io/paperstack-plugin-sdk/core';
import { type Action, rolesHolding } from '../roles/actions.js';
import type { Plugin } from './plugins.schemas.js';

type Addition = Plugin['adds'][number];

/**
 * The lowest role holding `action`. The Owner and Admins hold the same actions, so no action is
 * the Owner's alone.
 */
function seenFromOf(action: Action): Addition['seenFrom'] {
  const lowest = rolesHolding(action).at(-1);
  return lowest === undefined || lowest === 'owner' ? 'admin' : lowest;
}

/** An entry as each `ui` list writes it, as far as what it adds goes. */
interface Entry {
  key: string;
  call?: string | undefined;
  label?: string;
  title?: string;
}

/**
 * What `manifest`'s plugin adds to PaperStack (ADR 0101, ADR 0111): its toolbar button,
 * actions-menu items, sections, tab, fact lines, list actions, row-menu items and settings section,
 * in that order, each with the lowest role its call (or a list action's `needs`) lets through and
 * the level it needs on the document: View for a read call, Edit for a change call, the level a list
 * action's `needs` implies, and none for the settings section, which needs `plugins.manage`. A
 * section with no call needs only `documents.view`. Visibility always follows the call, so this
 * matches what `GET /api/v1/plugin-ui` gives each role.
 */
export function addsOf(manifest: PluginManifest): Addition[] {
  const calls = new Map((manifest.calls ?? []).map((call) => [call.key, call]));
  const called = (point: Addition['point'], list: readonly Entry[]): Addition[] =>
    list.map(({ key, call, label, title }) => {
      const found = call === undefined ? undefined : calls.get(call);
      return {
        point,
        key,
        label: label ?? title ?? key,
        seenFrom: seenFromOf(found?.needs ?? 'documents.view'),
        level: found?.kind === 'change' ? 'edit' : 'view',
      };
    });
  const {
    toolbar = [],
    actions = [],
    sections = [],
    tabs = [],
    facts = [],
    listActions = [],
    rowMenu = [],
    settingsSections = [],
  } = manifest.ui ?? {};
  return [
    ...called('document.toolbar', toolbar),
    ...called('document.actions', actions),
    ...called('document.sections', sections),
    ...called('document.tabs', tabs),
    ...called('document.facts', facts),
    ...listActions.map(({ key, label, needs }) => ({
      point: 'document.list.actions' as const,
      key,
      label,
      seenFrom: seenFromOf(needs),
      level: levelOfNeeds(needs),
    })),
    ...called('document.row-menu', rowMenu),
    ...settingsSections.map(({ key, title }) => ({
      point: 'settings.sections' as const,
      key,
      label: title,
      seenFrom: seenFromOf('plugins.manage'),
      level: null,
    })),
  ];
}
