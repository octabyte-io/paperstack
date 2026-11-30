// A multipart form as sent, read by the test environment itself rather than by `Request.formData()`:
// in Vitest's jsdom environment Node's own form reader fails on every file, as the `File` it makes
// is jsdom's, not the one it checks for. A screen test drawn there still uploads to the test
// environment.

/** A file part: its file name and type as sent, and its bytes. */
interface SentFilePart {
  readonly name: string;
  readonly type: string;
  readonly bytes: Uint8Array;
}

/** A multipart form's parts by name, in the order sent (the first part of a name wins). */
export interface SentForm {
  get(name: string): string | SentFilePart | null;
  keys(): string[];
}

/** The quoted `key` of a part's `Content-Disposition`, or undefined. */
function dispositionValue(disposition: string, key: string): string | undefined {
  return new RegExp(`;\\s*${key}="([^"]*)"`, 'iu').exec(disposition)?.[1];
}

/** One part's header and bytes, or undefined when it has no blank line between them. */
function partOf(raw: string): { headers: string; body: string } | undefined {
  const at = raw.indexOf('\r\n\r\n');
  if (at === -1) return undefined;
  return { headers: raw.slice(0, at), body: raw.slice(at + 4) };
}

/** The parts of a `multipart/form-data` body split by `boundary`, or undefined when unreadable. */
function partsOf(bytes: Uint8Array, boundary: string) {
  // Latin-1 keeps one character per byte, so a file's bytes come back exactly as sent.
  const pieces = Buffer.from(bytes).toString('latin1').split(`--${boundary}`);
  const last = pieces.findIndex((piece) => piece.startsWith('--'));
  if (pieces.length < 2 || last === -1) return undefined;
  const parts: [string, string | SentFilePart][] = [];
  for (const piece of pieces.slice(1, last)) {
    const part = partOf(piece.replace(/^\r\n/u, ''));
    if (!part?.body.endsWith('\r\n')) return undefined;
    const headers = Buffer.from(part.headers, 'latin1').toString('utf8');
    const disposition = /^content-disposition:(.*)$/imu.exec(headers)?.[1] ?? '';
    const name = dispositionValue(disposition, 'name');
    if (name === undefined) return undefined;
    const body = Buffer.from(part.body.slice(0, -2), 'latin1');
    const fileName = dispositionValue(disposition, 'filename');
    if (fileName === undefined) {
      parts.push([name, body.toString('utf8')]);
      continue;
    }
    const type = /^content-type:(.*)$/imu.exec(headers)?.[1]?.trim() ?? '';
    parts.push([name, { name: fileName, type, bytes: new Uint8Array(body) }]);
  }
  return parts;
}

/** `request`'s multipart form, or undefined when it sent none or one that can't be read. */
export async function sentFormOf(request: Request): Promise<SentForm | undefined> {
  const type = request.headers.get('content-type') ?? '';
  const boundary = /^multipart\/form-data;.*\bboundary=(?:"([^"]+)"|([^;\s]+))/iu.exec(type);
  const split = boundary?.[1] ?? boundary?.[2];
  if (split === undefined) return undefined;
  const parts = partsOf(new Uint8Array(await request.arrayBuffer()), split);
  if (!parts) return undefined;
  return {
    get: (name) => parts.find(([key]) => key === name)?.[1] ?? null,
    keys: () => parts.map(([key]) => key),
  };
}
