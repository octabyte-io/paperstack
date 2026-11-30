import { describe, expect, it } from 'vitest';
import {
  downloadToast,
  type Export,
  type ExportPreview,
  exportCover,
  exportHeading,
  exportNote,
  goInLine,
  leftOutLine,
  liveNote,
  roughSize,
  startOffLine,
  exportButtons,
  trayHeading,
  exportProgress,
  exportStatus,
  writtenLine,
} from './export-view';

const MB = 1024 * 1024;
const inLondon = { locale: 'en-GB', timeZone: 'Europe/London' };

/** An export of Clients, as `GET /api/v1/exports/{id}` answers it, in `state`. */
function clients(state: Export['state'], more: Partial<Export> = {}): Export {
  return {
    id: '0b6c1c55-3c43-4a53-9b0e-7a1d5a0c2f11',
    state,
    origin: 'web',
    scope: 'folder',
    scopeName: 'Clients',
    folderId: '4f1e6f1e-2a55-4c2f-8c0e-0d6c1c553c43',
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

const running = clients('running', { documentsDone: 1240, bytesWritten: 850 * MB });
const ready = clients('ready', {
  documentsDone: 5000,
  fileName: 'PaperStack export - Clients - 2026-11-04.zip',
  sizeBytes: 164 * MB,
  readyAt: '2026-11-04T10:00:00.000Z',
  keepUntil: '2026-11-11T10:00:00.000Z',
});

describe('the export tray', () => {
  it('says what it is exporting, and how it ended, in its header', () => {
    expect(trayHeading(clients('waiting'))).toBe('Exporting · Clients');
    expect(trayHeading(running)).toBe('Exporting · Clients');
    expect(trayHeading(ready)).toBe('Export ready · Clients');
    expect(trayHeading(clients('failed'))).toBe('Export failed · Clients');
    expect(trayHeading(clients('cancelled'))).toBe('Export cancelled · Clients');
  });

  it('says a waiting export is waiting to start', () => {
    expect(exportStatus(clients('waiting'), inLondon)).toBe('Waiting to start');
    expect(exportProgress(clients('waiting'))).toBeUndefined();
    expect(writtenLine(clients('waiting'))).toBeUndefined();
  });

  it('counts the documents done of a building export, with its bar and what it wrote', () => {
    expect(exportStatus(running, inLondon)).toBe('Building… 1,240 of 5,000 documents');
    expect(exportProgress(running)).toBeCloseTo(0.248);
    expect(writtenLine(running)).toBe('850 MB written');
  });

  it('gives a building export with nothing to write a full bar rather than none', () => {
    expect(exportProgress(clients('running', { documentCount: 0 }))).toBe(1);
  });

  it('says how big a ready export is and until when it is kept', () => {
    expect(exportStatus(ready, inLondon)).toBe('Ready · 164 MB · kept until 11 Nov 2026');
    expect(exportStatus(ready, { locale: 'en-US', timeZone: 'America/New_York' })).toBe(
      'Ready · 164 MB · kept until Nov 11, 2026',
    );
  });

  it('gives a failed export its short problem', () => {
    expect(exportStatus(clients('failed', { problem: 'storage is full' }), inLondon)).toBe(
      'Failed: storage is full',
    );
    expect(exportStatus(clients('failed'), inLondon)).toBe('Failed: something went wrong');
  });

  it('says an export was cancelled, or expired on its day', () => {
    expect(exportStatus(clients('cancelled'), inLondon)).toBe('Cancelled');
    expect(
      exportStatus(clients('expired', { keepUntil: '2026-11-02T08:00:00.000Z' }), inLondon),
    ).toBe('Expired on 2 Nov 2026');
  });

  it('offers Cancel while live, Download and Delete once ready, and × only once not live', () => {
    expect(exportButtons(clients('waiting'))).toEqual({
      cancel: true,
      download: false,
      remove: false,
      close: false,
    });
    expect(exportButtons(running)).toEqual({
      cancel: true,
      download: false,
      remove: false,
      close: false,
    });
    expect(exportButtons(ready)).toEqual({
      cancel: false,
      download: true,
      remove: true,
      close: true,
    });
    for (const state of ['failed', 'cancelled', 'expired'] as const)
      expect(exportButtons(clients(state))).toEqual({
        cancel: false,
        download: false,
        remove: false,
        close: true,
      });
  });

  it('tells a live export may be left, and promises an email only when one follows', () => {
    expect(liveNote(true)).toBe("You can keep working. We'll email you when it's ready.");
    expect(liveNote(false)).toBe('You can keep working.');
  });

  it('confirms a download with the name the ZIP is saved under', () => {
    expect(downloadToast(ready)).toBe('Downloading “PaperStack export - Clients - 2026-11-04.zip”');
  });
});

/** A preview as `POST /api/v1/exports/preview` answers it. */
function preview(more: Partial<ExportPreview> = {}): ExportPreview {
  return {
    documentCount: 238,
    leftOutCount: 12,
    roughSizeBytes: { all: 164 * MB, current: 102 * MB },
    refusal: null,
    emailsWhenDone: true,
    ...more,
  };
}

describe('the Export dialog', () => {
  const folder = { scope: 'folder', folderId: 'f1', name: 'Clients' } as const;
  const selection = { scope: 'selection', documentIds: ['d1', 'd2', 'd3'] } as const;
  const organization = { scope: 'organization' } as const;

  it('counts what goes in, with the folders inside for a folder', () => {
    expect(goInLine(preview(), folder)).toEqual({
      count: '238',
      words: 'documents go in, with the folders inside',
    });
    expect(goInLine(preview({ documentCount: 1 }), folder)).toEqual({
      count: '1',
      words: 'document goes in, with the folders inside',
    });
    expect(goInLine(preview({ documentCount: 1500 }), folder).count).toBe('1,500');
  });

  it('counts what goes in from a selection or the whole organization, with no folders part', () => {
    expect(goInLine(preview({ documentCount: 3 }), selection)).toEqual({
      count: '3',
      words: 'documents go in',
    });
    expect(goInLine(preview({ documentCount: 1 }), organization)).toEqual({
      count: '1',
      words: 'document goes in',
    });
  });

  it('names what is exported: the folder, the selected documents, or the whole organization', () => {
    expect(exportHeading(folder)).toEqual({ title: 'Export', subject: 'Clients' });
    expect(exportHeading(selection)).toEqual({ title: 'Export', subject: '3 selected documents' });
    expect(exportHeading({ scope: 'selection', documentIds: ['d1'] })).toEqual({
      title: 'Export',
      subject: '1 selected document',
    });
    expect(
      exportHeading({ scope: 'selection', documentIds: Array.from({ length: 1200 }, String) })
        .subject,
    ).toBe('1,200 selected documents');
    expect(exportHeading(organization)).toEqual({
      title: 'Export whole organization',
      subject: undefined,
    });
  });

  it('asks the api for the scope as its preview and start take it, without the shown name', () => {
    expect(exportCover(folder)).toEqual({ scope: 'folder', folderId: 'f1' });
    expect(exportCover(selection)).toEqual({ scope: 'selection', documentIds: ['d1', 'd2', 'd3'] });
    expect(exportCover(organization)).toEqual({ scope: 'organization' });
  });

  it('says how many are left out and why, only when some are', () => {
    expect(leftOutLine(preview())).toEqual({
      count: '12 left out',
      why: ': you may only view them. The archive lists them in ',
    });
    expect(leftOutLine(preview({ leftOutCount: 1 }))).toEqual({
      count: '1 left out',
      why: ': you may only view it. The archive lists it in ',
    });
    expect(leftOutLine(preview({ leftOutCount: 0 }))).toBeUndefined();
  });

  it('gives each version choice a rough size, never an exact one, and none when nothing goes in', () => {
    expect(roughSize(preview(), 'all')).toBe('about 164 MB');
    expect(roughSize(preview(), 'current')).toBe('about 102 MB');
    expect(roughSize(preview({ documentCount: 0 }), 'all')).toBeUndefined();
  });

  it('turns Start off with the reason when one is already waiting or being built', () => {
    const detail = 'You already have an export being built. Wait for it to finish, or cancel it.';
    expect(startOffLine(preview({ refusal: { code: 'export_in_progress', detail } }))).toBe(detail);
  });

  it('turns Start off with the reason when 5 ready exports are kept', () => {
    const detail = 'You already keep 5 ready exports. Delete one, or wait for one to expire.';
    expect(startOffLine(preview({ refusal: { code: 'too_many_ready_exports', detail } }))).toBe(
      detail,
    );
  });

  it('turns Start off when every document is View-only: nothing to export', () => {
    const detail =
      'Nothing to export: you may only view these documents, and export needs Download.';
    expect(
      startOffLine(preview({ documentCount: 0, refusal: { code: 'nothing_to_export', detail } })),
    ).toBe(detail);
  });

  it('leaves Start on otherwise, even for an empty folder', () => {
    expect(startOffLine(preview())).toBeUndefined();
    expect(startOffLine(preview({ documentCount: 0, leftOutCount: 0 }))).toBeUndefined();
  });

  it('promises an email only when email is set up', () => {
    expect(exportNote(preview())).toBe(
      "One ZIP, kept 7 days. Only you can download it. You can keep working. We'll email you when it's ready.",
    );
    expect(exportNote(preview({ emailsWhenDone: false }))).toBe(
      'One ZIP, kept 7 days. Only you can download it. You can keep working.',
    );
  });
});
