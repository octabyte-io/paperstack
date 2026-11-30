'use client';

import type { PreviewKind } from '@paperstack/preview-rule';
import { useEffect, useState } from 'react';
import { rateLimitedText } from '@/form-problem';
import { createApiClient } from '@/lib/api/client';

/**
 * What the viewer has of a document's file: still coming, drawable, without a preview, an older
 * version the document doesn't have, or failed (with why, when the api's flood limit refused it).
 */
export type PreviewFile =
  | { state: 'loading' }
  | { state: 'image'; address: string }
  | { state: 'text'; text: string; bytes: number }
  | { state: 'pdf'; data: ArrayBuffer }
  | { state: 'none' }
  | { state: 'missing' }
  | { state: 'failed'; why?: string };

/**
 * Fetches the current version of document `documentId` from the api's `/preview` once (or its
 * older `version` from `/versions/<number>/preview`, where a `404` means the document has no such
 * version) and keeps it as `drawing` needs: a picture's object URL (freed when the viewer moves on), its
 * UTF-8 text with how many bytes came (a long text comes cut), or a PDF's bytes. A `409` means the file has no preview; any other
 * failure, or no answer, means it failed (saying how long to wait when the flood limit refused it). Retry by mounting the caller again.
 */
export function usePreviewFile(
  documentId: string,
  drawing: PreviewKind,
  version?: number,
): PreviewFile {
  const [file, setFile] = useState<PreviewFile>({ state: 'loading' });
  useEffect(() => {
    const stop = new AbortController();
    let address: string | undefined;
    const load = async (): Promise<PreviewFile> => {
      const client = createApiClient();
      const { data, error, response } =
        version === undefined
          ? await client.GET('/api/v1/documents/{id}/preview', {
              params: { path: { id: documentId } },
              parseAs: 'blob',
              signal: stop.signal,
            })
          : await client.GET('/api/v1/documents/{id}/versions/{number}/preview', {
              params: { path: { id: documentId, number: String(version) } },
              parseAs: 'blob',
              signal: stop.signal,
            });
      if (response.status === 409) return { state: 'none' };
      if (version !== undefined && response.status === 404) return { state: 'missing' };
      if (!data) return { state: 'failed', why: rateLimitedText(error) };
      if (drawing === 'image') return { state: 'image', address: URL.createObjectURL(data) };
      const bytes = await data.arrayBuffer();
      if (drawing === 'pdf') return { state: 'pdf', data: bytes };
      return { state: 'text', text: new TextDecoder().decode(bytes), bytes: bytes.byteLength };
    };
    load().then(
      (loaded) => {
        if (loaded.state === 'image') address = loaded.address;
        if (stop.signal.aborted) {
          if (address !== undefined) URL.revokeObjectURL(address);
        } else setFile(loaded);
      },
      () => {
        if (!stop.signal.aborted) setFile({ state: 'failed' });
      },
    );
    return () => {
      stop.abort();
      if (address !== undefined) URL.revokeObjectURL(address);
    };
  }, [documentId, drawing, version]);
  return file;
}
