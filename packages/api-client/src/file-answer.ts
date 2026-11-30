// A file answer (a download, a preview, a thumbnail, the logo): the answer's own stream with what its
// headers say about the file. The client only reads those headers, never changes them.

/** What a call answering a file resolves to. */
export interface FileAnswer {
  /** The file's bytes as they arrive: read it, pipe it or cancel it; it is never loaded whole. */
  body: ReadableStream<Uint8Array>;
  /** The file's name from `Content-Disposition` (its `filename*` first), or `null` when not given. */
  fileName: string | null;
  /** The file's size in bytes from `Content-Length`, or `null` when not given. */
  size: number | null;
  /** The answer's `Content-Type`, or `null` when not given. */
  contentType: string | null;
}

/** The parameters of a `Content-Disposition` value, names in lower case, quoted values unquoted. */
function parametersOf(disposition: string): Map<string, string> {
  const parameters = new Map<string, string>();
  const parameter = /;\s*([^\s=;]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^\s;]*))/g;
  for (const [, name = '', quoted, bare = ''] of disposition.matchAll(parameter)) {
    const value = quoted === undefined ? bare : quoted.replace(/\\(.)/g, '$1');
    parameters.set(name.toLowerCase(), value);
  }
  return parameters;
}

/** An RFC 8187 extended value (`UTF-8''Rechnung%20M%C3%A4rz.pdf`) as text, or `null` when unreadable. */
function extendedValue(value: string): string | null {
  const [, charset = '', encoded = ''] = /^([^']*)'[^']*'(.*)$/.exec(value) ?? [];
  const bytes: number[] = [];
  for (let at = 0; at < encoded.length; at += 1) {
    if (encoded[at] === '%' && /^[\da-f]{2}$/i.test(encoded.slice(at + 1, at + 3))) {
      bytes.push(Number.parseInt(encoded.slice(at + 1, at + 3), 16));
      at += 2;
    } else {
      bytes.push(encoded.charCodeAt(at));
    }
  }
  try {
    return new TextDecoder(charset.toLowerCase(), { fatal: true }).decode(new Uint8Array(bytes));
  } catch {
    return null;
  }
}

/** The file name a `Content-Disposition` value gives, preferring `filename*` over `filename`. */
function fileNameOf(disposition: string | null): string | null {
  if (disposition === null) return null;
  const parameters = parametersOf(disposition);
  const extended = parameters.get('filename*');
  const fromExtended = extended === undefined ? null : extendedValue(extended);
  return fromExtended ?? parameters.get('filename') ?? null;
}

function sizeOf(length: string | null): number | null {
  return length !== null && /^\d+$/.test(length.trim()) ? Number(length) : null;
}

/** The file answer of a successful `response`, its body left unread. */
export function fileAnswerOf(response: Response): FileAnswer {
  const { headers } = response;
  return {
    // An empty file has no body at all; it still gets a stream, an empty one.
    body: response.body ?? new Blob([]).stream(),
    fileName: fileNameOf(headers.get('content-disposition')),
    size: sizeOf(headers.get('content-length')),
    contentType: headers.get('content-type'),
  };
}
