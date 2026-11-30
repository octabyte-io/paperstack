// Files the checks upload, with contents of their own, so a check never finds another check's
// upload as a duplicate of its own; a whole list read through the api-client's paging; and the
// bytes of a file answer.
import type { FileAnswer, PaperStack } from '@octabyte-io/paperstack-api-client';

/** A small text file named `name`, holding `text` (a fresh one unless given). */
export const textFile = (name: string, text = `${name} ${crypto.randomUUID()}`): File =>
  new File([text], name, { type: 'text/plain' });

/** A 1×1 PNG image. */
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
  'base64',
);

/** A 1×1 PNG image named `name`. */
export const pngFile = (name: string): File => new File([png], name, { type: 'image/png' });

/** Uploads a text file named `name` as `ps`, and answers the new document. */
export const upload = (ps: PaperStack, name: string, text?: string) =>
  ps.documents.upload({ body: { file: textFile(name, text) } });

/** Everything `items` gives, in order: `Array.fromAsync`, which the api's es2024 types lack. */
export async function allOf<T>(items: AsyncIterable<T>): Promise<T[]> {
  const all: T[] = [];
  for await (const item of items) all.push(item);
  return all;
}

/** Reads a file answer's bytes, and answers them as text. */
export const textOf = async (file: FileAnswer): Promise<string> => new Response(file.body).text();

/** Reads a file answer's bytes to the end, and answers the file answer itself. */
export async function drained(file: FileAnswer): Promise<FileAnswer> {
  await new Response(file.body).arrayBuffer();
  return file;
}
