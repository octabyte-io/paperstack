// The files a document's versions keep, as the real api sends them: a download answers the
// uploaded bytes, saved under the document's file name. Kept simple on purpose: a preview and a
// thumbnail are one fixed placeholder picture, for any version that would have one.
import { canPreview } from '@paperstack/preview-rule';

import type { Answer } from './answer.js';
import { Refusal } from './refusal.js';
import { withExtensionOf } from './sent-files.js';
import { documentOf, seenDocument } from './seen.js';
import { sightOf } from './sight.js';
import { versionOf } from './version-answers.js';
import { currentOf, type StoredVersion } from './world.js';

/** The one placeholder picture every preview and thumbnail shows: a 1×1 WebP. */
const placeholder = Buffer.from(
  'UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAwA0JaQAA3AA/vuUAAA=',
  'base64',
);

/** `attachment`, with an ASCII `filename` and, when the name needs it, a UTF-8 `filename*`. */
function attachment(fileName: string): string {
  const ascii = fileName.replace(/[^\x20-\x7e]/gu, '?').replace(/["\\]/gu, '\\$&');
  return ascii === fileName
    ? `attachment; filename="${ascii}"`
    : `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

/** What a download sends: always "save, never open", never cached. */
const downloadOf = (bytes: Uint8Array, fileName: string, mimeType: string) => ({
  status: 200,
  file: {
    bytes,
    headers: {
      'content-type': mimeType,
      'content-length': String(bytes.length),
      'content-disposition': attachment(fileName),
      'x-content-type-options': 'nosniff',
      'cache-control': 'private, no-store',
      'accept-ranges': 'none',
    },
  },
});

/**
 * A preview of `version`, saved as `fileName`: `409 document_has_no_preview` unless it is a PDF,
 * JPG, PNG, WebP or TXT, else the placeholder picture.
 */
function previewOf(version: StoredVersion, fileName: string) {
  if (!canPreview(version.mimeType)) {
    throw new Refusal(
      'document_has_no_preview',
      'This type of file has no preview. Download it to open it.',
    );
  }
  return downloadOf(placeholder, fileName, 'image/webp');
}

const downloadDocument: Answer = ({ world, caller, path }) => {
  const document = documentOf(world, sightOf(world, caller), path.id ?? '', 'download');
  const current = currentOf(document);
  return downloadOf(current.bytes, document.fileName, current.mimeType);
};

const previewDocument: Answer = ({ world, caller, path }) => {
  const document = documentOf(world, sightOf(world, caller), path.id ?? '', 'view');
  return previewOf(currentOf(document), document.fileName);
};

const downloadDocumentVersion: Answer = ({ world, caller, path }) => {
  const sight = sightOf(world, caller);
  const { document, version } = versionOf(
    world,
    sight,
    path.id ?? '',
    path.number ?? '',
    'download',
  );
  const fileName = withExtensionOf(document.fileName, version.fileName);
  return downloadOf(version.bytes, fileName, version.mimeType);
};

const previewDocumentVersion: Answer = ({ world, caller, path }) => {
  const sight = sightOf(world, caller);
  const { document, version } = versionOf(world, sight, path.id ?? '', path.number ?? '', 'view');
  return previewOf(version, withExtensionOf(document.fileName, version.fileName));
};

const getDocumentVersionThumbnail: Answer = ({ world, caller, path }) => {
  const document = seenDocument(world, sightOf(world, caller), path.id ?? '');
  const number = path.number ?? '';
  if (!document || !/^[1-9][0-9]{0,8}$/u.test(number) || !document.versions[Number(number) - 1]) {
    throw new Refusal('thumbnail_not_found', 'This thumbnail does not exist.');
  }
  return {
    status: 200,
    file: {
      bytes: placeholder,
      headers: {
        'content-type': 'image/webp',
        'content-length': String(placeholder.length),
        'cache-control': 'private, max-age=31536000, immutable',
      },
    },
  };
};

export const fileAnswers: Readonly<Record<string, Answer>> = {
  downloadDocument,
  previewDocument,
  downloadDocumentVersion,
  previewDocumentVersion,
  getDocumentVersionThumbnail,
};
