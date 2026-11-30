import { describe, expect, it } from 'vitest';
import { kept, lineWith, limits, MB, saved, states } from './testing/upload-line';
import { emptyLine, nextLine } from './upload-line';

// A new version handed over by the "Upload new version" pop-up, closed while it was sending.
const scan = { name: 'Lease scan.png', size: 2 * MB, newVersionOf: 'd1' };
const handedOver = { type: 'handedOver', file: scan, sent: 0.4, limits } as const;
const v2 = { ...saved, fileName: 'Lease.png', versionNumber: 2 };

describe('a new version handed over by its pop-up', () => {
  it('joins the end of the line still sending, with how much is sent, starting nothing anew', () => {
    const change = nextLine(lineWith(1), handedOver);
    expect(states(change.line)).toEqual(['1.pdf sending', 'Lease scan.png sending']);
    expect(change.line.files[1]).toMatchObject({ id: '2', sent: 0.4 });
    expect(change.start).toEqual([]);
    expect(change.fingerprint).toBeUndefined();
  });

  it('hands over the saved version, not a new document', () => {
    const sending = nextLine(emptyLine, handedOver).line;
    const change = nextLine(sending, {
      type: 'finished',
      id: '1',
      outcome: { kind: 'answered', status: 201, body: { ...v2, duplicateOf: [kept] } },
    });
    expect(change.savedVersion).toEqual({
      document: { ...v2, duplicateOf: [kept] },
      duplicateOf: [kept],
    });
    expect(change.saved).toBeUndefined();
    // Its bytes matching another document's never offers to trash the document itself.
    expect(change.line.files[0]).not.toHaveProperty('alreadyExisted');
  });

  it('names no reply match when the pop-up uploaded it anyway', () => {
    const sending = nextLine(emptyLine, { ...handedOver, anyway: true }).line;
    const change = nextLine(sending, {
      type: 'finished',
      id: '1',
      outcome: { kind: 'answered', status: 201, body: { ...v2, duplicateOf: [kept] } },
    });
    expect(change.savedVersion?.duplicateOf).toEqual([]);
  });

  it('is sent again, unchecked, on Retry after the connection dropped', () => {
    const sending = nextLine(emptyLine, handedOver).line;
    const failed = nextLine(sending, {
      type: 'finished',
      id: '1',
      outcome: { kind: 'connection-dropped' },
    }).line;
    expect(failed.files[0]).toMatchObject({ state: 'failed', canRetry: true });
    const retried = nextLine(failed, { type: 'retried', id: '1' });
    expect(retried.start).toEqual([{ id: '1', file: scan, state: 'sending', sent: 0 }]);
  });

  it("says the document isn't available, with no Retry, when it was deleted meanwhile", () => {
    const sending = nextLine(emptyLine, handedOver).line;
    const change = nextLine(sending, {
      type: 'finished',
      id: '1',
      outcome: {
        kind: 'answered',
        status: 404,
        body: { code: 'document_not_found', detail: 'Document d1 not found' },
      },
    });
    expect(change.line.files[0]).toMatchObject({
      state: 'failed',
      message: "This document isn't available",
      canRetry: false,
    });
  });
});
