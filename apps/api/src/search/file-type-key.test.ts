import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { searchCalls } from '../testing/search.js';
import { startUploadHarness } from '../testing/upload-harness.js';

const pdf = 'application/pdf';
const doc = 'application/msword';
const docx = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const xls = 'application/vnd.ms-excel';
const xlsx = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

describe('GET /api/v1/search: type:', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let calls: ReturnType<typeof searchCalls>;

  beforeAll(async () => {
    harness = await startUploadHarness();
    calls = searchCalls(harness);
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** The ids found by `words`, in any order. */
  const found = async (words: string) => (await calls.find(words)).sort();

  /** One document of each type, every file name ending in `.pdf`, and their ids. */
  async function addTyped() {
    const add = (title: string, mimeType: string) =>
      calls.add({ title, fileName: `${title}.pdf`, mimeType });
    return {
      pdf: await add('Invoice pdf', pdf),
      doc: await add('Invoice doc', doc),
      docx: await add('Invoice docx', docx),
      xls: await add('Invoice xls', xls),
      xlsx: await add('Invoice xlsx', xlsx),
      jpg: await add('Invoice jpg', 'image/jpeg'),
      png: await add('Invoice png', 'image/png'),
      webp: await add('Invoice webp', 'image/webp'),
      text: await add('Invoice text', 'text/plain'),
    };
  }

  it('finds the types by the names the Type column shows, ignoring case, never by file name', async () => {
    const typed = await addTyped();

    expect(await found('type:pdf')).toEqual([typed.pdf]);
    expect(await found('type:=pdf')).toEqual([typed.pdf]);
    expect(await found('TYPE:Word')).toEqual([typed.doc, typed.docx].sort());
    expect(await found('type:EXCEL')).toEqual([typed.xls, typed.xlsx].sort());
    expect(await found('type:jpg')).toEqual([typed.jpg]);
    expect(await found('type:png')).toEqual([typed.png]);
  });

  it('takes the other spellings of word, excel and jpg', async () => {
    const typed = await addTyped();

    for (const words of ['type:doc', 'type:docx']) {
      expect(await found(words)).toEqual([typed.doc, typed.docx].sort());
    }
    for (const words of ['type:xls', 'type:xlsx']) {
      expect(await found(words)).toEqual([typed.xls, typed.xlsx].sort());
    }
    expect(await found('type:jpeg')).toEqual([typed.jpg]);
  });

  it('finds any picture with type:image, and an exact MIME type as typed', async () => {
    const typed = await addTyped();

    expect(await found('type:image')).toEqual([typed.jpg, typed.png, typed.webp].sort());
    expect(await found('type:text/plain')).toEqual([typed.text]);
    expect(await found('type:Image/WebP')).toEqual([typed.webp]);
    expect(await found('type:application/zip')).toEqual([]);
  });

  it("judges the current version's type only", async () => {
    const nowWord = await calls.add({ title: 'Contract', mimeType: pdf });
    await calls.addVersion(nowWord, docx);
    const nowPdf = await calls.add({ title: 'Contract', mimeType: docx });
    await calls.addVersion(nowPdf, pdf);

    expect(await found('type:pdf')).toEqual([nowPdf]);
    expect(await found('type:word')).toEqual([nowWord]);
  });

  it('finds any of a comma list, and leaves the types out under a leading -', async () => {
    const typed = await addTyped();

    expect(await found('type:pdf,png')).toEqual([typed.pdf, typed.png].sort());
    expect(await found('invoice -type:word,image')).toEqual(
      [typed.pdf, typed.xls, typed.xlsx, typed.text].sort(),
    );
    expect(await found('type:pdf -type:pdf')).toEqual([]);
  });

  it('echoes the MIME types each name stands for', async () => {
    const { status, body } = await calls.search(
      `q=${encodeURIComponent('-type:word,docx,image type:Text/Plain')}`,
    );

    expect(status).toBe(200);
    expect(body.words).toEqual([
      {
        kind: 'key',
        text: '-type:word,docx,image',
        start: 0,
        end: 21,
        negated: true,
        key: { kind: 'builtin', name: 'type' },
        value: { kind: 'file_types', mimeTypes: [doc, docx, 'image/*'] },
      },
      {
        kind: 'key',
        text: 'type:Text/Plain',
        start: 22,
        end: 37,
        negated: false,
        key: { kind: 'builtin', name: 'type' },
        value: { kind: 'file_types', mimeTypes: ['text/plain'] },
      },
    ]);
  });

  it('lists a type name it does not know as unknown_value, and no value as missing_value', async () => {
    const problem = async (words: string) =>
      (await calls.search(`q=${encodeURIComponent(words)}`)).body;

    expect(await problem('invoice type:pfd')).toMatchObject({
      code: 'search_words_not_understood',
      problems: [{ word: 'type:pfd', start: 8, end: 16, kind: 'unknown_value' }],
    });
    expect(await problem('type:pdf,contract type:a/b/c type:')).toMatchObject({
      problems: [
        { word: 'type:pdf,contract', start: 0, end: 17, kind: 'unknown_value' },
        { word: 'type:a/b/c', start: 18, end: 28, kind: 'unknown_value' },
        { word: 'type:', start: 29, end: 34, kind: 'missing_value' },
      ],
    });
  });
});
