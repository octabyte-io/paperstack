import { describe, expect, it } from 'vitest';
import { twoVersionsSent } from '../testing/two-versions-sent.js';

// What a plugin's manifest is checked against: each event name still sent, its versions, the
// version a bare name hears and each replaced version's newer one.

describe('SentEvents.versionsByName', () => {
  const sent = twoVersionsSent();

  it('marks a replaced version with the version replacing it', () => {
    expect(sent.versionsByName('1.2.0')['document.updated']).toEqual({
      versions: [1, 2],
      bare: 1,
      replacedBy: { 1: 2 },
    });
  });

  it('has a bare name hear the newest version on 0.x', () => {
    expect(sent.versionsByName('0.9.0')['document.updated']).toMatchObject({ bare: 2 });
  });

  it('marks nothing for a name sent in one version', () => {
    expect(sent.versionsByName('1.2.0')['document.created']).toEqual({
      versions: [1],
      bare: 1,
      replacedBy: {},
    });
  });
});
