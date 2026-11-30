import { describe, expect, it } from 'vitest';
import { emptyLine, type LineEvent, nextLine, type UploadLine } from './upload-line';
import { kept, limits, MB, nextUnique, states } from './testing/upload-line';
import type { FileFacts } from './upload-answer';

const hr = { id: 'hr', name: 'HR' };
const sales = { id: 'sales', name: 'Sales' };

/** `names` as small PDFs, each to go into `folder`. */
const into = (folder: { id: string; name: string }, ...names: string[]): FileFacts[] =>
  names.map((name) => ({ name, size: MB, folder }));

const folderGone = {
  kind: 'answered' as const,
  status: 404,
  body: {
    type: 'about:blank',
    title: 'Not Found',
    status: 404,
    code: 'folder_not_found',
    detail: 'This folder does not exist.',
  },
};

const goneText = "The folder 'HR' isn't available any more, so this file wasn't saved.";

/** A line of picks, each checked through with no Duplicate found. */
function picked(...picks: FileFacts[][]): UploadLine {
  let line: UploadLine = emptyLine;
  for (const files of picks) line = nextUnique(line, { type: 'picked', files, limits }).line;
  return line;
}

describe('when the folder files are going into is no longer available', () => {
  it('fails that file, stops the files waiting to go there, and sends the others', () => {
    const line = picked(
      into(hr, 'a.pdf', 'b.pdf'),
      into(sales, 'c.pdf', 'd.pdf'),
      into(hr, 'e.pdf', 'f.pdf'),
    );
    expect(states(line)).toEqual([
      'a.pdf sending',
      'b.pdf sending',
      'c.pdf sending',
      'd.pdf waiting',
      'e.pdf waiting',
      'f.pdf waiting',
    ]);

    const {
      line: next,
      start,
      refresh,
    } = nextUnique(line, {
      type: 'finished',
      id: '1',
      outcome: folderGone,
    });

    expect(states(next)).toEqual([
      'a.pdf failed',
      'b.pdf sending',
      'c.pdf sending',
      'd.pdf sending',
      'e.pdf failed',
      'f.pdf failed',
    ]);
    for (const id of ['1', '5', '6']) {
      expect(next.files.find((file) => file.id === id)).toMatchObject({
        message: goneText,
        canRetry: false,
      });
    }
    expect(start.map(({ file }) => file.name)).toEqual(['d.pdf']);
    expect(refresh).toBe(true);
  });

  it('never sends a stopped file anywhere, not even to the top', () => {
    const line = picked(into(hr, 'a.pdf', 'b.pdf', 'c.pdf', 'd.pdf'));

    const { line: next, start } = nextUnique(line, {
      type: 'finished',
      id: '1',
      outcome: folderGone,
    });

    expect(start).toEqual([]);
    expect(states(next)).toEqual([
      'a.pdf failed',
      'b.pdf sending',
      'c.pdf sending',
      'd.pdf failed',
    ]);
  });

  it('stops a file being checked for that folder, and a Duplicate waiting for an answer', () => {
    let line: UploadLine = nextLine(emptyLine, {
      type: 'picked',
      files: into(hr, 'a.pdf', 'b.pdf', 'c.pdf'),
      limits,
    }).line;
    const step = (event: LineEvent) => {
      const change = nextLine(line, event);
      line = change.line;
      return change;
    };
    // a.pdf is sent; b.pdf turns out to be a Duplicate; c.pdf is still being checked.
    step({ type: 'fingerprinted', id: '1', sha256: '1'.repeat(64) });
    step({ type: 'checked', id: '1', duplicateOf: [] });
    step({ type: 'fingerprinted', id: '2', sha256: '2'.repeat(64) });
    step({ type: 'checked', id: '2', duplicateOf: [kept] });
    expect(states(line)).toEqual(['a.pdf sending', 'b.pdf duplicate', 'c.pdf checking']);

    const { stop } = step({ type: 'finished', id: '1', outcome: folderGone });

    expect(states(line)).toEqual(['a.pdf failed', 'b.pdf failed', 'c.pdf failed']);
    expect(stop).toEqual(['3']);
  });

  it('keeps the line going as before for a new version whose document is gone', () => {
    const line = picked(into(hr, 'a.pdf', 'b.pdf', 'c.pdf', 'd.pdf'));

    const { line: next, refresh } = nextUnique(line, {
      type: 'finished',
      id: '1',
      outcome: { ...folderGone, body: { ...folderGone.body, code: 'document_not_found' } },
    });

    expect(states(next).at(-1)).toBe('d.pdf sending');
    expect(refresh).toBeUndefined();
  });
});
