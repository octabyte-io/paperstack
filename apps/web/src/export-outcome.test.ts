import { describe, expect, it } from 'vitest';
import { previewOutcome, startOutcome, tooManySelectedText } from './export-outcome';
import { folderNotAvailableText, serverTroubleText } from './form-problem';

const inProgress = {
  code: 'export_in_progress',
  detail: 'You already have an export being built. Wait for it to finish, or cancel it.',
};

describe('what comes of starting an export', () => {
  it('follows the export the api started', () => {
    const exported = { id: 'e1', state: 'waiting' };

    expect(startOutcome(202, exported)).toEqual({ kind: 'started', exported });
  });

  it("says a refusal in the api's own words, as a second tab gets them", () => {
    expect(startOutcome(409, inProgress)).toEqual({ kind: 'refused', message: inProgress.detail });
  });

  it('says the folder went away meanwhile', () => {
    expect(startOutcome(404, { code: 'folder_not_found', detail: 'Folder not found.' })).toEqual({
      kind: 'refused',
      message: folderNotAvailableText,
    });
  });

  it('says too many documents are selected when the request is too large to send', () => {
    const tooLarge = {
      code: 'request_too_large',
      detail: 'The request is larger than the api reads.',
    };

    expect(startOutcome(413, tooLarge)).toEqual({ kind: 'refused', message: tooManySelectedText });
    expect(previewOutcome(413, tooLarge)).toEqual({
      kind: 'refused',
      message: tooManySelectedText,
    });
    expect(tooManySelectedText).toBe(
      'Too many documents are selected to export at once. Select fewer, or export their folder instead.',
    );
  });

  it('says the server had trouble when it did not answer', () => {
    expect(startOutcome(0, undefined)).toEqual({ kind: 'refused', message: serverTroubleText });
  });
});

describe('what comes of asking what an export would hold', () => {
  it('shows the preview', () => {
    const preview = { documentCount: 3 };

    expect(previewOutcome(200, preview)).toEqual({ kind: 'previewed', preview });
  });

  it('says the folder went away, or the server had trouble', () => {
    expect(previewOutcome(404, { code: 'folder_not_found', detail: 'x' })).toEqual({
      kind: 'refused',
      message: folderNotAvailableText,
    });
    expect(previewOutcome(500, undefined)).toEqual({ kind: 'refused', message: serverTroubleText });
  });
});
