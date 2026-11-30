import { describe, expect, it } from 'vitest';
import { exportMarks, isFaded, startedLine, withExport, withoutExport } from './export-list';
import type { Export } from './export-view';

const inLondon = { locale: 'en-GB', timeZone: 'Europe/London' };

/** An export of Clients, as `GET /api/v1/exports` lists it, in `state`. */
function clients(state: Export['state'], more: Partial<Export> = {}): Export {
  return {
    id: 'e1',
    state,
    origin: 'web',
    scope: 'folder',
    scopeName: 'Clients',
    folderId: 'f1',
    versions: 'all',
    documentCount: 5000,
    leftOutCount: 12,
    documentsDone: 0,
    bytesWritten: 0,
    fileName: null,
    sizeBytes: null,
    problem: null,
    asOf: null,
    createdAt: '2026-11-04T09:12:00.000Z',
    readyAt: null,
    keepUntil: null,
    finishedAt: null,
    ...more,
  };
}

describe('a row of the Exports page', () => {
  it('says when the export started, in the viewer\'s clock: "Started Today, 9:12"', () => {
    const exported = clients('running');

    expect(startedLine(exported, new Date('2026-11-04T15:00:00Z'), inLondon).label).toBe(
      'Started Today, 9:12',
    );
    expect(startedLine(exported, new Date('2026-11-05T15:00:00Z'), inLondon).label).toBe(
      'Started Yesterday, 9:12',
    );
    expect(startedLine(exported, new Date('2026-11-09T15:00:00Z'), inLondon).label).toBe(
      'Started 4 Nov',
    );
    expect(startedLine(exported, new Date('2026-11-04T09:12:30Z'), inLondon).label).toBe(
      'Started just now',
    );
    expect(startedLine(exported, new Date('2026-11-09T15:00:00Z'), inLondon).full).toBe(
      '4 Nov 2026, 09:12',
    );
  });

  it('marks the version choice and how many were left out, none when none were', () => {
    expect(exportMarks(clients('ready'))).toEqual(['All versions', '12 left out']);
    expect(exportMarks(clients('ready', { versions: 'current', leftOutCount: 0 }))).toEqual([
      'Current version only',
    ]);
    expect(exportMarks(clients('ready', { leftOutCount: 1234 }), { locale: 'en-US' })).toEqual([
      'All versions',
      '1,234 left out',
    ]);
  });

  it('fades expired and cancelled exports only', () => {
    expect(isFaded(clients('expired'))).toBe(true);
    expect(isFaded(clients('cancelled'))).toBe(true);
    for (const state of ['waiting', 'running', 'ready', 'failed'] as const)
      expect(isFaded(clients(state))).toBe(false);
  });
});

describe('the Exports page list', () => {
  const older = clients('ready', { id: 'e0' });
  const live = clients('running', { id: 'e1' });

  it('puts an export read again in its own place, and leaves the others', () => {
    const readAgain = { ...live, documentsDone: 2500 };

    expect(withExport([live, older], readAgain)).toEqual([readAgain, older]);
    expect(withExport([live, older], clients('ready', { id: 'gone' }))).toEqual([live, older]);
  });

  it('drops a deleted export', () => {
    expect(withoutExport([live, older], 'e0')).toEqual([live]);
  });
});
