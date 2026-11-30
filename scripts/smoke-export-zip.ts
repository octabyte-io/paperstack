// The export pass's checks of an export's ZIP (scripts/smoke-export.ts): downloading it whole and
// resumed with Range, its files' SHA-256 and documents.csv against the api, and nothing in it past
// the person's level.
import type { ReadableStreamReadResult } from 'node:stream/web';
import { downloadFile, expectEqual, get, sha256, step, webUrl } from './smoke-http.ts';
import { folderName, unzip } from './smoke-export-stack.ts';

/** A document as the api answers it, the fields checked here. */
interface ApiDocument {
  id: string;
  title: string;
  fileName: string;
  description: string;
  versionNumber: number;
  folder: { name: string } | null;
  tags: { name: string }[];
  values: { fieldId: string; value?: unknown }[];
  createdAt: string;
  updatedAt: string;
  createdBy: { name: string };
}

/** An export as the api answers it, the fields checked here. */
export interface ApiExport {
  id: string;
  state: string;
  documentCount: number;
  leftOutCount: number;
  fileName: string | null;
  sizeBytes: number | null;
}

/** The words OCR read on version 1 of `documentId`, as the api holds them. */
export async function ocrText(cookie: string, documentId: string): Promise<string> {
  const text = await get(`/api/v1/documents/${documentId}/versions/1/text`, cookie);
  expectEqual(text.status, 200, 'GET /versions/1/text status');
  const { pluginTexts } = JSON.parse(text.body) as {
    pluginTexts: { plugin: string; text: string }[];
  };
  return pluginTexts.find(({ plugin }) => plugin === 'ocr')?.text ?? '';
}

/** The export download `id` as `caller` (a cookie or a token), with `headers` added. */
export const download = (
  id: string,
  caller: Record<string, string>,
  headers: Record<string, string> = {},
) =>
  fetch(`${webUrl}/api/v1/exports/${id}/download`, {
    headers: { ...caller, ...headers },
    signal: AbortSignal.timeout(60_000),
  });

/** A ZIP downloaded, read back, with its top folder's name. */
export interface Downloaded {
  exported: ApiExport;
  zip: Buffer;
  top: string;
  entries: Map<string, Buffer>;
}

/** Downloads export `exported` whole as `cookie` and reads it back. */
export async function downloadWhole(exported: ApiExport, cookie: string): Promise<Downloaded> {
  const got = await download(exported.id, { cookie });
  const zip = Buffer.from(await got.arrayBuffer());
  const fileName = exported.fileName ?? '';
  expectEqual(
    {
      status: got.status,
      size: zip.length,
      ranges: got.headers.get('accept-ranges'),
      named: got.headers.get('content-disposition')?.includes('filename=') ?? false,
    },
    { status: 200, size: exported.sizeBytes, ranges: 'bytes', named: true },
    'download',
  );
  return { exported, zip, top: fileName.replace(/\.zip$/, ''), entries: await unzip(zip) };
}

/** Downloads half of `downloaded`'s ZIP, drops the line, and asks for the rest with Range. */
export async function resumesWithRange(
  { exported, zip }: Downloaded,
  cookie: string,
): Promise<void> {
  const half = Math.floor(zip.length / 2);
  const first = await download(exported.id, { cookie });
  const reader = first.body?.getReader();
  const chunks: Buffer[] = [];
  for (let length = 0; reader !== undefined && length < half;) {
    const read: ReadableStreamReadResult<Uint8Array> = await reader.read();
    if (read.done) break;
    chunks.push(Buffer.from(read.value));
    length += read.value.length;
  }
  await reader?.cancel();
  const kept = Buffer.concat(chunks).subarray(0, half);
  const rest = await download(
    exported.id,
    { cookie },
    {
      range: `bytes=${String(half)}-`,
      'if-range': first.headers.get('etag') ?? '',
    },
  );
  expectEqual(
    { status: rest.status, range: rest.headers.get('content-range') },
    { status: 206, range: `bytes ${String(half)}-${String(zip.length - 1)}/${String(zip.length)}` },
    'the resumed part',
  );
  const whole = Buffer.concat([kept, Buffer.from(await rest.arrayBuffer())]);
  expectEqual(sha256(whole), sha256(zip), 'SHA-256 of the resumed ZIP');
}

/** The api's documents `ids` as `cookie` sees them, each with its versions' SHA-256 (oldest first). */
async function apiDocuments(ids: string[], cookie: string) {
  return Promise.all(
    ids.map(async (id) => {
      const document = JSON.parse(
        (await get(`/api/v1/documents/${id}`, cookie)).body,
      ) as ApiDocument;
      const versions = (
        JSON.parse((await get(`/api/v1/documents/${id}/versions`, cookie)).body) as {
          items: { number: number; sha256: string }[];
        }
      ).items;
      return { document, versions };
    }),
  );
}

/** One CSV file's rows, each its cells (every cell quoted, as the export writes them). */
const csvRows = (csv: Buffer | undefined) =>
  (csv?.toString('utf8') ?? '')
    .replace(/^\uFEFF/u, '')
    .split('\r\n')
    .filter((line) => line !== '')
    .map((line) =>
      [...line.matchAll(/"((?:[^"]|"")*)"/g)].map(([, cell = '']) => cell.replaceAll('""', '"')),
    );

/** What Ali may take of "Invoices 2026", as he (`aliCookie`) sees it, and its Amount field. */
interface Taken {
  aliCookie: string;
  amountId: string;
  /** The documents Ali may take: March statement, the receipt and Taxes: Q1. */
  taken: string[];
  receipt: string;
}

/** A number field's value as documents.csv writes it: its exact decimal, or nothing. */
const amountOf = (value: { value?: unknown } | undefined) =>
  typeof value?.value === 'string' ? value.value : '';

/** Every file's SHA-256, documents.csv and the receipt's OCR text are the api's. */
export async function filesAreTheApis({ top, entries }: Downloaded, filled: Taken): Promise<void> {
  const { aliCookie: cookie } = filled;
  const documents = await apiDocuments(filled.taken, cookie);
  await step('every file in files/ has the SHA-256 of a version the api downloads', async () => {
    const zipped = [...entries]
      .filter(([path]) => path.startsWith(`${top}/files/`) && !path.endsWith('/'))
      .map(([, bytes]) => sha256(bytes));
    const versions = documents.flatMap(({ versions }) => versions.map((version) => version.sha256));
    expectEqual(zipped.sort(), [...versions].sort(), 'SHA-256 of the files');
    for (const { document, versions: each } of documents) {
      for (const { number, sha256: stored } of each) {
        expectEqual(
          (await downloadFile(cookie, document.id, number)).sha256,
          stored,
          `${document.title} v${String(number)}`,
        );
      }
    }
  });
  await step('documents.csv lists each document as the api answers it', () => {
    const [header, ...rows] = csvRows(entries.get(`${top}/documents.csv`));
    expectEqual(
      header,
      [
        'Path in ZIP',
        'Title',
        'File name',
        'Description',
        'Folder',
        'Tags',
        'Amount',
        'Current version',
        'Number of versions',
        'Uploaded by',
        'Uploaded at',
        'Last changed at',
      ],
      'header',
    );
    const expected = documents.map(({ document: d, versions }) => [
      d.title,
      d.fileName,
      d.description,
      d.folder?.name ?? '',
      d.tags.map(({ name }) => name).join('; '),
      amountOf(d.values.find(({ fieldId }) => fieldId === filled.amountId)),
      String(d.versionNumber),
      String(versions.length),
      d.createdBy.name,
      d.createdAt,
      d.updatedAt,
    ]);
    const byTitle = (a: string[], b: string[]) => (a[0] ?? '').localeCompare(b[0] ?? '');
    expectEqual(rows.map((row) => row.slice(1)).sort(byTitle), expected.sort(byTitle), 'rows');
    for (const [path = ''] of rows) {
      expectEqual(entries.has(`${top}/${path}`), true, `${path} in the ZIP`);
    }
  });
  await step('the receipt’s OCR text in text/ is the api’s', async () => {
    const text = entries.get(`${top}/text/${folderName}/Reçu café.jpg - ocr.txt`)?.toString('utf8');
    expectEqual(text, await ocrText(cookie, filled.receipt), 'OCR text');
  });
}

/** Payroll (View-only) only in left out.csv; Board minutes (limited) and Old draft (trash) nowhere. */
export function holdsNothingPastLevel({ top, entries }: Downloaded): void {
  const inTrees = [...entries.keys()].filter((path) => /\/(files|text)\//.test(path));
  for (const title of ['Payroll', 'Board minutes', 'Old draft']) {
    expectEqual(
      inTrees.filter((path) => path.includes(title)),
      [],
      `${title} in files/ or text/`,
    );
  }
  expectEqual(
    csvRows(entries.get(`${top}/left out.csv`)),
    [
      ['Title', 'Folder', 'Reason'],
      ['Payroll', `${folderName}/Ali views only`, 'You may only view it'],
    ],
    'left out.csv',
  );
  const words = [...entries]
    .filter(([path]) => !path.includes('/files/'))
    .map(([path, bytes]) => `${path}\n${bytes.toString('utf8')}`)
    .join('\n');
  for (const hidden of ['Board minutes', 'Old draft']) {
    expectEqual(words.includes(hidden), false, `${hidden} named in the ZIP`);
  }
}
