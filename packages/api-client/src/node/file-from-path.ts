import { openAsBlob } from 'node:fs';
import { basename } from 'node:path';

/**
 * The file at `path` as a `File` to upload, named after the path's last part. Its bytes are read
 * from disk bit by bit as the upload sends them, never loaded whole into memory. Changing the file
 * on disk before it is sent makes reading it fail.
 */
export async function fileFromPath(path: string): Promise<File> {
  const blob = await openAsBlob(path);
  // A File made of a Blob keeps pointing at the same bytes on disk; nothing is read here.
  return new File([blob], basename(path));
}
