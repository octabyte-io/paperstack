import { readFile } from 'node:fs/promises';

/** The real sample files on hand, one per family, by their extension. */
export type SampleExtension =
  'pdf' | 'png' | 'jpg' | 'heic' | 'docx' | 'xlsx' | 'doc' | 'xls' | 'odt';

/**
 * The bytes of a real sample file (`samples/sample.<extension>`), copied from the `file-type` library's
 * MIT test fixtures (its licence is beside them). The HEIC sample is the first 8 KB of a photo; the
 * Word sample is over 64 KB, so its first 64 KB show only the old Office container.
 */
export const sample = (extension: SampleExtension): Promise<Buffer> =>
  readFile(new URL(`samples/sample.${extension}`, import.meta.url));
