// What a call sends as its body: JSON, or for an upload (a body holding a `File`) a multipart body.
// Outside browsers it is streamed from the file with its size up front, so a big file never sits
// whole in memory and the api can refuse one too big before reading it (413). Browsers get plain
// `FormData`, which every one of them can send.

/** The parts of a `RequestInit` a body sets. */
export interface SentBody {
  body: string | FormData | ReadableStream<Uint8Array> | null;
  headers: Record<string, string>;
  duplex?: 'half';
  redirect?: 'error';
}

type Fields = Record<string, unknown>;

const encoder = new TextEncoder();

function isUpload(body: unknown): body is Fields {
  if (typeof body !== 'object' || body === null) return false;
  return Object.values(body).some((value) => value instanceof Blob);
}

/**
 * Whether the client runs in Node, Bun or Deno, which can stream a request body. Read from
 * `navigator.userAgent`, which each of them sets to its own name (`Node.js/24`, `Bun/1.2`,
 * `Deno/2.4`), or jsdom's (`... jsdom/30.1.2`): jsdom is a page made inside Node for tests, whose
 * own `FormData` Node's `fetch` can't send. Anything else, browsers first, is sent `FormData`.
 */
function streamsUploads(): boolean {
  const agent = (globalThis as { navigator?: { userAgent?: unknown } }).navigator?.userAgent;
  return typeof agent === 'string' && /^(Node\.js|Bun|Deno)\/|\bjsdom\//.test(agent);
}

/** A file's bytes as a stream; jsdom's files have no `stream()`, so theirs are read whole. */
function streamOfFile(file: Blob): ReadableStream<Uint8Array> {
  if (typeof (file as Partial<Blob>).stream === 'function') return file.stream();
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(new Uint8Array(await file.arrayBuffer()));
      controller.close();
    },
  });
}

/** The body's text fields first (the api reads them before the file), then its files. */
function partsOf(fields: Fields): [string, string | File][] {
  const parts = Object.entries(fields).flatMap(([name, value]): [string, string | File][] => {
    if (value === undefined) return [];
    if (value instanceof File) return [[name, value]];
    if (typeof value === 'string') return [[name, value]];
    throw new TypeError(`PaperStack: body.${name} must be text or a File`);
  });
  return parts.toSorted(([, a], [, b]) => Number(a instanceof File) - Number(b instanceof File));
}

function formDataOf(fields: Fields): SentBody {
  const form = new FormData();
  for (const [name, value] of partsOf(fields)) form.append(name, value);
  return { body: form, headers: {} };
}

/** A name or file name inside a part's header, escaped as browsers do. */
const quoted = (text: string) =>
  `"${text.replaceAll('"', '%22').replaceAll('\r', '%0D').replaceAll('\n', '%0A')}"`;

/** One multipart body read piece by piece: bytes as they are, files from their own streams. */
function streamOf(pieces: (Uint8Array | Blob)[], signal: AbortSignal | null) {
  let reading: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let next = 0;
  const closeFile = (reason: unknown) => {
    reading?.cancel(reason).catch(() => undefined);
    reading = undefined;
  };
  /** The next bytes to send, or nothing once the body is done. */
  const nextBytes = async (): Promise<Uint8Array | undefined> => {
    for (;;) {
      if (reading !== undefined) {
        const { done, value } = await reading.read();
        if (!done) return value;
        reading = undefined;
      }
      const piece = pieces[next++];
      // Text is told from files by `Blob`: jsdom's `TextEncoder` gives another realm's Uint8Array.
      if (piece === undefined || !(piece instanceof Blob)) return piece;
      reading = streamOfFile(piece).getReader();
    }
  };
  let stopReading = () => {
    // Set once the stream starts.
  };
  return new ReadableStream<Uint8Array>({
    start(controller) {
      // Cancelling the call closes the file being read, whatever `fetch` does with the body.
      stopReading = () => {
        closeFile(signal?.reason);
        controller.error(signal?.reason);
      };
      signal?.addEventListener('abort', stopReading, { once: true });
    },
    async pull(controller) {
      const bytes = await nextBytes();
      if (signal?.aborted) return;
      if (bytes !== undefined) {
        controller.enqueue(bytes);
        return;
      }
      signal?.removeEventListener('abort', stopReading);
      controller.close();
    },
    cancel(reason) {
      signal?.removeEventListener('abort', stopReading);
      closeFile(reason);
    },
  });
}

function streamedOf(fields: Fields, signal: AbortSignal | null): SentBody {
  const boundary = `PaperStack-${crypto.randomUUID()}`;
  const pieces: (Uint8Array | Blob)[] = [];
  for (const [name, value] of partsOf(fields)) {
    if (typeof value === 'string') {
      const header = `Content-Disposition: form-data; name=${quoted(name)}\r\n\r\n`;
      pieces.push(encoder.encode(`--${boundary}\r\n${header}${value}\r\n`));
      continue;
    }
    const type = value.type === '' ? 'application/octet-stream' : value.type;
    const header =
      `Content-Disposition: form-data; name=${quoted(name)}; filename=${quoted(value.name)}\r\n` +
      `Content-Type: ${type}\r\n\r\n`;
    pieces.push(encoder.encode(`--${boundary}\r\n${header}`), value, encoder.encode('\r\n'));
  }
  pieces.push(encoder.encode(`--${boundary}--\r\n`));
  const size = pieces.reduce(
    (sum, piece) => sum + (piece instanceof Blob ? piece.size : piece.length),
    0,
  );
  return {
    body: streamOf(pieces, signal),
    headers: {
      'content-type': `multipart/form-data; boundary=${boundary}`,
      'content-length': String(size),
    },
    duplex: 'half',
    // A redirect would need the body sent again, which a stream can't be.
    redirect: 'error',
  };
}

/** What a call sends for `body`: nothing, JSON, or an upload's multipart body. */
export function sentBodyOf(body: unknown, signal: AbortSignal | null): SentBody {
  if (body === undefined) return { body: null, headers: {} };
  if (!isUpload(body)) {
    return { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } };
  }
  return streamsUploads() ? streamedOf(body, signal) : formDataOf(body);
}
