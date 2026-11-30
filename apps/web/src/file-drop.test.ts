import { describe, expect, it } from 'vitest';
import { carriesFiles, droppedFiles } from './file-drop';

/** One dropped item as the browser hands it over: a file, a folder, or text. */
const fileItem = (name: string) => ({
  kind: 'file',
  webkitGetAsEntry: () => ({ isDirectory: false }),
  getAsFile: () => ({ name, size: 10 }),
});
// A folder also shows up as a "file", but an empty bogus one.
const folderItem = (name: string) => ({
  kind: 'file',
  webkitGetAsEntry: () => ({ isDirectory: true }),
  getAsFile: () => ({ name, size: 0 }),
});
const textItem = {
  kind: 'string',
  webkitGetAsEntry: () => null,
  getAsFile: () => null,
};

describe('a drag over the page', () => {
  it('lights the drop area up when it carries files', () => {
    expect(carriesFiles(['Files'])).toBe(true);
    expect(carriesFiles(['text/uri-list', 'Files'])).toBe(true);
  });

  it('lights nothing up for plain text or a link', () => {
    expect(carriesFiles(['text/plain'])).toBe(false);
    expect(carriesFiles(['text/uri-list', 'text/html'])).toBe(false);
    expect(carriesFiles([])).toBe(false);
  });
});

describe('a drop', () => {
  it('keeps the files, in drop order', () => {
    expect(droppedFiles([fileItem('a.pdf'), fileItem('b.pdf')])).toEqual({
      files: [
        { name: 'a.pdf', size: 10 },
        { name: 'b.pdf', size: 10 },
      ],
      folders: 0,
    });
  });

  it('counts folders apart and keeps them out of the files', () => {
    expect(droppedFiles([folderItem('Scans'), fileItem('a.pdf'), folderItem('Old')])).toEqual({
      files: [{ name: 'a.pdf', size: 10 }],
      folders: 2,
    });
  });

  it('keeps a file the browser gives no entry for', () => {
    const noEntry = { ...fileItem('a.pdf'), webkitGetAsEntry: () => null };

    expect(droppedFiles([noEntry]).files).toEqual([{ name: 'a.pdf', size: 10 }]);
  });

  it('leaves out text and links dragged along with the files', () => {
    expect(droppedFiles([textItem, fileItem('a.pdf')])).toEqual({
      files: [{ name: 'a.pdf', size: 10 }],
      folders: 0,
    });
  });
});
