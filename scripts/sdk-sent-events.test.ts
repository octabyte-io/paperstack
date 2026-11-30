import { describe, expect, it } from 'vitest';

import { sdkSentEvents } from './sdk-sent-events.ts';

/** A catalogue file entry for one event name and version. */
const entry = (name: string, version: number, noLongerSent: boolean, sentAt1_0: boolean) => ({
  name,
  version,
  noLongerSent,
  sentAt1_0,
});

describe('sdkSentEvents', () => {
  const catalogue = {
    events: [
      entry('thing.moved', 1, true, false),
      { ...entry('thing.moved', 2, false, true), replacedBy: 3 },
      entry('thing.moved', 3, false, false),
      entry('thing.made', 1, false, true),
      entry('thing.gone', 1, true, false),
    ],
  };

  it('lists each name still sent with its versions still sent and each replaced version’s newer one; a bare name hears the newest on 0.x', () => {
    expect(sdkSentEvents(catalogue, '0.9.0')).toContain(
      [
        'export const sentEvents = {',
        "  'thing.moved': { versions: [2, 3], bare: 3, replacedBy: { 2: 3 } },",
        "  'thing.made': { versions: [1], bare: 1 },",
        '} as const;',
      ].join('\n'),
    );
  });

  it('has a bare name hear the version sent at 1.0 on 1.x', () => {
    expect(sdkSentEvents(catalogue, '1.2.0')).toContain(
      "  'thing.moved': { versions: [2, 3], bare: 2, replacedBy: { 2: 3 } },",
    );
  });
});
