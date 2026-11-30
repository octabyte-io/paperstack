import { describe, expect, it } from 'vitest';
import { changeLines } from './audit-changes';
import type { AuditEntry } from './audit-entry';

/** The "What changed" lines of an entry for `activity` about a `kind` with `details`. */
const linesOf = (
  activity: AuditEntry['activity'],
  details: Record<string, unknown>,
  kind: AuditEntry['subject']['kind'] = 'document',
) => changeLines({ activity, subject: { kind, id: 'x1', name: 'Something' }, details });

describe('what a plugin run’s audit entry changed', () => {
  it('shows a plugin command run by its button’s words and its key', () => {
    expect(
      linesOf('plugin.command_run', { command: 'tidy-up', label: 'Tidy up' }, 'plugin'),
    ).toEqual([
      { label: 'Command key', value: 'tidy-up' },
      { label: 'Command', value: 'Tidy up' },
    ]);
  });

  it('shows a plugin call run by the plugin and the call, each by its words and its key', () => {
    expect(
      linesOf('plugin.call_run', {
        plugin: 'auto-tag',
        pluginName: 'Auto-tag by file type',
        call: 'retag',
        label: 'Re-tag',
      }),
    ).toEqual([
      { label: 'Plugin key', value: 'auto-tag' },
      { label: 'Plugin', value: 'Auto-tag by file type' },
      { label: 'Call key', value: 'retag' },
      { label: 'Call', value: 'Re-tag' },
    ]);
  });

  it('shows a plugin list action run by the plugin, the action, its job, run and count', () => {
    expect(
      linesOf(
        'plugin.list_action_run',
        {
          plugin: 'auto-tag',
          pluginName: 'Auto-tag by file type',
          action: 'retag-many',
          label: 'Re-tag',
          job: 'tag-existing',
          run: '0193a6f2-9f41-7a7e-8d42-6f8b1e5a7c91',
          documents: 20,
        },
        'plugin',
      ),
    ).toEqual([
      { label: 'Plugin key', value: 'auto-tag' },
      { label: 'Plugin', value: 'Auto-tag by file type' },
      { label: 'List action key', value: 'retag-many' },
      { label: 'List action', value: 'Re-tag' },
      { label: 'Job key', value: 'tag-existing' },
      { label: 'Run', value: '0193a6f2-9f41-7a7e-8d42-6f8b1e5a7c91' },
      { label: 'Documents', value: '20' },
    ]);
  });

  it('shows a stopped job run by its job’s label and key, and the run’s id', () => {
    expect(
      linesOf(
        'plugin.run_stopped',
        { job: 'tidy', label: 'Tidy', run: '0193a6f2-9f41-7a7e-8d42-6f8b1e5a7c91' },
        'plugin',
      ),
    ).toEqual([
      { label: 'Job key', value: 'tidy' },
      { label: 'Job', value: 'Tidy' },
      { label: 'Run', value: '0193a6f2-9f41-7a7e-8d42-6f8b1e5a7c91' },
    ]);
  });

  it('shows failed items tried again by the job, the old run and how many items', () => {
    expect(
      linesOf(
        'plugin.failed_items_retried',
        { job: 'sort', label: 'Sort', run: '0193a6f2-9f41-7a7e-8d42-6f8b1e5a7c91', items: 6 },
        'plugin',
      ),
    ).toEqual([
      { label: 'Job key', value: 'sort' },
      { label: 'Job', value: 'Sort' },
      { label: 'Run tried again', value: '0193a6f2-9f41-7a7e-8d42-6f8b1e5a7c91' },
      { label: 'Items tried again', value: '6' },
    ]);
  });
});
