import { existsSync, readFileSync } from 'node:fs';
import { ProblemException } from '../api-pattern/problem.js';
import { readOnce } from '../api-pattern/raw-file.js';

/**
 * The notices the image build wrote at the app's root, beside `dist/`, from what the image ships
 * (ADR 0155). Never committed, so a checkout has none until something writes one.
 */
const noticesFile = new URL('../../THIRD-PARTY-NOTICES.txt', import.meta.url);

/**
 * The file's text, read on the first call that finds it and kept: it never changes while the api
 * runs. Refused as `404 not_found` while there is no file.
 */
export const thirdPartyNotices = readOnce(() => {
  if (!existsSync(noticesFile)) {
    throw new ProblemException(
      404,
      'not_found',
      'This install has no third-party notices: only an image build writes them.',
    );
  }
  return readFileSync(noticesFile);
});
