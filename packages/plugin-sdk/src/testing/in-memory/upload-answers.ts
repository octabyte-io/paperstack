// What the real api says about uploading before an upload: the limits on one file (an install's
// defaults: 100 MB, any type), and the documents already keeping the same bytes; and the
// organization's logo, which only PaperStack's own screens set.
import type { Answer } from './answer.js';
import { Refusal, validationFailed } from './refusal.js';
import { duplicatesOf } from './sent-files.js';
import { sightOf } from './sight.js';

/** The largest file one upload may hold, as an install that changes nothing allows. */
const maxSizeBytes = 100 * 1024 * 1024;

const getUploadLimits: Answer = () => ({
  status: 200,
  body: { maxSizeBytes, allowedTypes: null },
});

const findDuplicateDocuments: Answer = ({ world, caller, query }) => {
  const sha256 = String(query.sha256);
  if (!/^[0-9a-f]{64}$/u.test(sha256)) {
    throw validationFailed([{ field: 'sha256', message: 'Must be 64 lowercase hex characters.' }]);
  }
  return {
    status: 200,
    body: { duplicateOf: duplicatesOf(world, sightOf(world, caller), sha256) },
  };
};

const getOrganizationLogo: Answer = ({ world, path }) => {
  const { logo } = world;
  if (!logo || logo.id !== path.logoId?.toLowerCase()) {
    throw new Refusal('logo_not_found', "This is not the organization's current logo.");
  }
  return {
    status: 200,
    file: {
      bytes: logo.bytes,
      headers: {
        'content-type': 'image/png',
        'content-length': String(logo.bytes.length),
        'content-disposition': 'inline',
        'cache-control': 'private, max-age=31536000, immutable',
      },
    },
  };
};

export const uploadAnswers: Readonly<Record<string, Answer>> = {
  getUploadLimits,
  findDuplicateDocuments,
  getOrganizationLogo,
};
