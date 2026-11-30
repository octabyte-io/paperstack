import { answeredOutcome, sentShare, uploadAddress, versionUploadAddress } from '@/upload-outcome';
import type { UploadOutcome } from '@/upload-answer';

/** What the page hears while a file is sent: how much is sent (0 to 1), then how it ended. */
export interface UploadListener {
  progress: (sent: number) => void;
  finished: (outcome: UploadOutcome) => void;
}

/**
 * Sends `form` to `address` by `POST`. `XMLHttpRequest`, not `fetch`, because only it tells how
 * much of the body is sent. The browser marks the request same-origin (`Sec-Fetch-Site`), which is
 * all the api's cross-site check needs. Every answer, "session ended" and "not allowed" too, is
 * reported as how the upload ended: the caller's rules decide what follows. Returns how to cancel;
 * a cancelled upload reports nothing more.
 */
function sendForm(
  address: string,
  form: FormData,
  listener: UploadListener,
): { cancel: () => void } {
  const request = new XMLHttpRequest();
  request.open('POST', address);
  request.upload.addEventListener('progress', (event) => {
    const sent = sentShare(event);
    if (sent !== undefined) listener.progress(sent);
  });
  request.addEventListener('load', () => {
    listener.finished(
      answeredOutcome(
        request.status,
        request.responseText,
        request.getResponseHeader('retry-after'),
      ),
    );
  });
  const dropped = () => {
    listener.finished({ kind: 'connection-dropped' });
  };
  request.addEventListener('error', dropped);
  request.addEventListener('timeout', dropped);
  request.send(form);
  return {
    cancel: () => {
      request.abort();
    },
  };
}

/**
 * Sends `file` to `POST /api/v1/documents` as a form with one `file` part, into folder `folderId`
 * (none: the top). See {@link sendForm}.
 */
export function sendUpload(
  file: File,
  folderId: string | undefined,
  listener: UploadListener,
): { cancel: () => void } {
  const form = new FormData();
  form.append('file', file);
  return sendForm(uploadAddress(folderId), form, listener);
}

/**
 * Sends `file` as a new version of document `documentId` to `POST /api/v1/documents/{id}/versions`,
 * with its Change note `note` first (the api reads the note before the file's bytes). See
 * {@link sendForm}.
 */
export function sendVersion(
  documentId: string,
  file: File,
  note: string,
  listener: UploadListener,
): { cancel: () => void } {
  const form = new FormData();
  form.append('changeNote', note);
  form.append('file', file);
  return sendForm(versionUploadAddress(documentId), form, listener);
}
