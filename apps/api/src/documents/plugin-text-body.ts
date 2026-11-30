import type { IncomingMessage, ServerResponse } from 'node:http';
import { HttpStatus } from '@nestjs/common';
import { megabytes, versionTextLimits } from '@paperstack/limits';
import bodyParser from 'body-parser';
import { ProblemException } from '../api-pattern/problem.js';

/**
 * Where plugin text is handed in: the controller's address and its handler's below it, as
 * `PluginTextController` is routed, so the body reader below is mounted on exactly that address.
 */
export const pluginTextRoute = {
  controller: 'v1/documents/:id/versions/:number',
  handler: 'plugin-text',
} as const;

/** Where plugin text is handed in, as Express matches it (under the api's `api` prefix). */
export const pluginTextPath = `/api/${pluginTextRoute.controller}/${pluginTextRoute.handler}`;

/** The largest body handing in plugin text may send, in words, such as "8 MB". */
export const pluginTextBodyLimit = megabytes(versionTextLimits.mostHandInBytes);

const readJson = bodyParser.json({ limit: versionTextLimits.mostHandInBytes });

/** The answer for a body over the limit. */
const textTooLarge = () =>
  new ProblemException(
    HttpStatus.PAYLOAD_TOO_LARGE,
    'text_too_large',
    `The text is larger than ${pluginTextBodyLimit}, so nothing was saved.`,
  );

/** Whether `error` is the body reader refusing a body over its limit. */
const isTooLarge = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  'type' in error &&
  error.type === 'entity.too.large';

/**
 * Reads the JSON body of a plugin text hand-in, up to `versionTextLimits.mostHandInBytes` (ADR
 * 0116; every other JSON body keeps Nest's limit), before the api's own reader (which then leaves
 * it be): a bigger one is answered `413 text_too_large`. Mounted on that address alone, at start-up
 * (see `configureApi`).
 */
export function pluginTextBody(
  request: IncomingMessage,
  response: ServerResponse,
  next: (error?: unknown) => void,
): void {
  readJson(request, response, (error?: unknown) => {
    next(isTooLarge(error) ? textTooLarge() : error);
  });
}
