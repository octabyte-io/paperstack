import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { EventEnvelope, eventCatalogue, exampleEventOf } from './event-shapes.js';

// Every event shape in the catalogue carries what the docs show for it: a one-sentence meaning and
// an example event that passes its own shape, checked as strictly as the recorder checks.
describe('the event shapes', () => {
  const everyShape = eventCatalogue.all().map(({ name, version, shape }) => ({
    label: `${name} version ${String(version)}`,
    name,
    version,
    shape,
  }));

  it('cover every event at version 1, with each newer version next to it', () => {
    const newer: Record<string, number[]> = {
      'membership.created': [2],
      'plugin.disabled': [2],
    };

    expect(everyShape.map(({ label }) => label)).toEqual(
      [
        'document.created',
        'document.updated',
        'document.moved',
        'document.tagged',
        'document.untagged',
        'document.value_changed',
        'document.trashed',
        'document.restored',
        'document.deleted',
        'version.created',
        'version.text_saved',
        'version.text_read',
        'folder.created',
        'folder.updated',
        'folder.moved',
        'folder.deleted',
        'folder.access_changed',
        'document.access_changed',
        'tag.created',
        'tag.updated',
        'tag.deleted',
        'field.created',
        'field.updated',
        'field.deleted',
        'option.created',
        'option.updated',
        'option.deleted',
        'invite.created',
        'invite.renewed',
        'invite.cancelled',
        'membership.created',
        'membership.updated',
        'membership.deactivated',
        'membership.reactivated',
        'organization.created',
        'organization.updated',
        'plugin.installed',
        'plugin.enabled',
        'plugin.disabled',
        'plugin.uninstalled',
        'plugin.data_deleted',
        'plugin.updated',
      ].flatMap((name) =>
        [1, ...(newer[name] ?? [])].map((version) => `${name} version ${String(version)}`),
      ),
    );
  });

  it.each(everyShape)('$label has a one-sentence meaning', ({ shape }) => {
    expect(shape.meaning).toMatch(/^[A-Z][^.]*\.$/);
  });

  it.each(everyShape)(
    '$label has an example that passes its own shape',
    ({ name, version, shape }) => {
      const strict = z.strictObject({ ...EventEnvelope.shape, data: shape.data });

      const checked = strict.safeParse(exampleEventOf(name, version));

      expect(checked.error).toBeUndefined();
      expect(checked.data).toMatchObject({ name, version, subject: { kind: shape.subject } });
    },
  );

  it('names events about people by their membership, never by a person', () => {
    const subjectOf = (kind: string) =>
      EventEnvelope.shape.subject.safeParse({ kind, id: '0193a6f1-2c3d-7e4f-8a5b-6c7d8e9f0a04' });

    expect(subjectOf('membership').success).toBe(true);
    expect(subjectOf('person').success).toBe(false);
    expect(subjectOf('access_token').success).toBe(false);
  });
});
