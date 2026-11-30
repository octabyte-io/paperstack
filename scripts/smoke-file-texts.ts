// File text in `pnpm smoke` (scripts/smoke.ts), on the built images: a real text PDF, a DOCX and
// an old Word DOC uploaded through the web port are each found by a word only inside the file (so
// `pdftotext`, the Office reader and `word-extractor` ship in the api image), and the image holds
// no LibreOffice and no Java. The thumbnail smoke's outage steps (scripts/smoke-thumbnails.ts) also
// check text with the helpers here.
import { textPdf, wordDocFile, wordFile } from '@paperstack/config/test-files';
import { inApi } from './smoke-compose.ts';
import { expectEqual, get, step, uploadFile } from './smoke-http.ts';

/** How long reading a file's text may take: the worker's first PDF starts Poppler. */
const readingSeconds = 60;

/** A file to upload, by name, and its bytes. */
export interface Sample {
  name: string;
  bytes: Buffer;
}

/** Uploads `sample` through the web port, sent once (trying again would upload a second copy). */
export async function uploadOnce(cookie: string, sample: Sample): Promise<string> {
  let documentId = '';
  await step(
    `POST /api/v1/documents keeps ${sample.name} and answers 201`,
    async () => {
      const uploaded = await uploadFile(cookie, sample.name, sample.bytes);
      expectEqual(uploaded.status, 201, 'POST /api/v1/documents status');
      documentId = uploaded.document.id;
    },
    0,
  );
  return documentId;
}

/** Whether searching `word` lists document `documentId` (other documents may hold the word too). */
export async function searchLists(
  cookie: string,
  word: string,
  documentId: string,
): Promise<boolean> {
  const found = await get(`/api/v1/search?q=${encodeURIComponent(word)}`, cookie);
  expectEqual(found.status, 200, 'GET /api/v1/search status');
  const { items } = JSON.parse(found.body) as { items: { id: string }[] };
  return items.some(({ id }) => id === documentId);
}

/**
 * Waits up to `seconds` (by default as long as reading a file's text may take) until searching
 * `word` (only inside the file) finds document `documentId`.
 */
export function isFoundByText(
  cookie: string,
  documentId: string,
  word: string,
  what: string,
  seconds = readingSeconds,
): Promise<void> {
  return step(
    `${what} is found by "${word}", a word only inside it`,
    async () => {
      expectEqual(await searchLists(cookie, word, documentId), true, `found by "${word}"`);
    },
    seconds,
  );
}

/** Fails unless searching `word` (only inside the file) leaves document `documentId` out. */
export function isNotFoundByText(
  cookie: string,
  documentId: string,
  word: string,
  what: string,
): Promise<void> {
  return step(`${what} is not found by "${word}" yet`, async () => {
    expectEqual(await searchLists(cookie, word, documentId), false, `found by "${word}"`);
  });
}

/**
 * Before the api restart: a real text PDF (its word on page 2), a DOCX and a DOC are each found by
 * a word inside that is not in its name, and the api image holds no LibreOffice and no Java.
 */
export async function fileTextsAreRead(cookie: string): Promise<void> {
  const samples = [
    { sample: { name: 'smoke-scan.pdf', bytes: textPdf() }, word: 'harbourmaster' },
    { sample: { name: 'smoke-lease.docx', bytes: wordFile() }, word: 'marigold' },
    { sample: { name: 'smoke-letter.doc', bytes: wordDocFile() }, word: 'hollis' },
  ];
  const uploaded = [];
  for (const { sample, word } of samples) {
    uploaded.push({ name: sample.name, word, documentId: await uploadOnce(cookie, sample) });
  }
  for (const { name, word, documentId } of uploaded) {
    await isFoundByText(cookie, documentId, word, name);
  }
  await step('the api image holds no LibreOffice and no Java', async () => {
    expectEqual(
      await inApi('command -v soffice libreoffice java || true'),
      '',
      'LibreOffice or Java programs',
    );
  });
}
