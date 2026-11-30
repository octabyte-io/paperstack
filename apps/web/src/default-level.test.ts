import { describe, expect, it } from 'vitest';
import { defaultLevelChoices, everyoneCan, loweringQuestion } from './default-level';

/** The checklist's lines that are ticked. */
const ticked = (level: Parameters<typeof everyoneCan>[0]) =>
  everyoneCan(level)
    .filter(({ met }) => met)
    .map(({ label }) => label);

describe('the Default level choice', () => {
  it('offers Can view to Can delete, never Can manage access', () => {
    expect(defaultLevelChoices.map(({ level, words }) => [level, words])).toEqual([
      ['view', 'Can view'],
      ['download', 'Can download'],
      ['upload', 'Can upload'],
      ['edit', 'Can edit'],
      ['delete', 'Can delete'],
    ]);
  });
});

describe('the "Everyone can…" checklist', () => {
  it('always lists the five things, in order', () => {
    expect(everyoneCan('view').map(({ label }) => label)).toEqual([
      'Open and preview documents',
      'Download files',
      'Upload new documents',
      'Rename and change details, upload new versions, make subfolders',
      'Move documents out and send them to the trash',
    ]);
  });

  it.each([
    ['view', ['Open and preview documents']],
    ['download', ['Open and preview documents', 'Download files']],
    ['upload', ['Open and preview documents', 'Download files', 'Upload new documents']],
    [
      'edit',
      [
        'Open and preview documents',
        'Download files',
        'Upload new documents',
        'Rename and change details, upload new versions, make subfolders',
      ],
    ],
    [
      'delete',
      [
        'Open and preview documents',
        'Download files',
        'Upload new documents',
        'Rename and change details, upload new versions, make subfolders',
        'Move documents out and send them to the trash',
      ],
    ],
  ] as const)('ticks what Can %s allows and leaves the rest unticked', (level, allowed) => {
    expect(ticked(level)).toEqual(allowed);
  });
});

describe('the confirm before lowering the Default level', () => {
  it('asks when the level goes down, with what everyone keeps', () => {
    expect(loweringQuestion('delete', 'view')).toEqual({
      question: 'Lower the default level to Can view?',
      text: 'Everyone not named on a folder will only be able to view in open folders and at the top.',
    });
    expect(loweringQuestion('edit', 'download')?.text).toBe(
      'Everyone not named on a folder will only be able to view and download in open folders and at the top.',
    );
    expect(loweringQuestion('delete', 'edit')).toEqual({
      question: 'Lower the default level to Can edit?',
      text: 'Everyone not named on a folder will only be able to view, download, upload and edit in open folders and at the top.',
    });
  });

  it('does not ask when the level goes up or stays', () => {
    expect(loweringQuestion('view', 'delete')).toBeUndefined();
    expect(loweringQuestion('download', 'upload')).toBeUndefined();
    expect(loweringQuestion('edit', 'edit')).toBeUndefined();
  });
});
