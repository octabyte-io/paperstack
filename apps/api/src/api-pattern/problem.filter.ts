import { type IncomingMessage, STATUS_CODES } from 'node:http';
import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { ErrorReporter } from '../error-reports/error-reporter.js';
import { errorFrames, errorText } from '../logging/logged-error.js';
import { currentRequestContext } from '../logging/request-context.js';
import { routeOf } from '../metrics/http-metrics.js';
import { bearerChallenge } from './bearer-challenge.js';
import { type Problem, ProblemException } from './problem.js';

const internalError = new ProblemException(
  HttpStatus.INTERNAL_SERVER_ERROR,
  'internal_error',
  'Something went wrong on our side. Please try again.',
);

const notFound = new ProblemException(
  HttpStatus.NOT_FOUND,
  'not_found',
  'Nothing exists at this address.',
);
const badRequest = new ProblemException(
  HttpStatus.BAD_REQUEST,
  'bad_request',
  'The request could not be handled.',
);

const requestTooLarge = new ProblemException(
  HttpStatus.PAYLOAD_TOO_LARGE,
  'request_too_large',
  'The request is larger than the api reads, so nothing was done.',
);

/** Whether `error` is the JSON body reader refusing a body over its limit. */
const isBodyTooLarge = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  'type' in error &&
  error.type === 'entity.too.large';

/** The id of the request being answered, for the person to quote: what the admin searches the logs for. */
function requestIdNow(): Pick<Problem, 'requestId'> {
  const requestId = currentRequestContext()?.requestId;
  return requestId === undefined ? {} : { requestId };
}

/**
 * Nest's own 4xx errors as a problem with a generic detail: an unknown address is `404 not_found`,
 * anything else (unreadable JSON, …) `400 bad_request`, so only listed codes are ever sent.
 */
function fromHttpException(exception: HttpException): ProblemException {
  return exception.getStatus() === 404 ? notFound : badRequest;
}

/**
 * Answers every error as RFC 9457 problem details (`application/problem+json`). Unexpected
 * errors become a generic `500 internal_error` carrying the request id; their details go only to
 * the api log, and they are reported to the admin's tracker when `SENTRY_DSN` is set (ADR 0127).
 * Problems the api explains itself, whatever their status, are not reported.
 */
@Catch()
export class ProblemFilter implements ExceptionFilter {
  private readonly logger = new Logger('Problem');

  constructor(
    private readonly adapterHost: HttpAdapterHost,
    private readonly errorReporter: ErrorReporter,
  ) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const problem = this.toProblem(exception);
    const request: IncomingMessage = host.switchToHttp().getRequest();
    if (problem === internalError) {
      this.errorReporter.report(exception, {
        request: { method: request.method ?? '', route: routeOf(request), status: problem.status },
      });
    }
    const body: Problem = {
      type: 'about:blank',
      title: STATUS_CODES[problem.status] ?? 'Error',
      status: problem.status,
      detail: problem.detail,
      code: problem.code,
      ...(problem.errors && { errors: problem.errors }),
      ...problem.members,
      ...(problem.code === 'internal_error' && requestIdNow()),
    };
    const { httpAdapter } = this.adapterHost;
    const response: unknown = host.switchToHttp().getResponse();
    const headers = { ...problem.headers };
    // Every 401 says how to authenticate (RFC 9110), unless it already said more.
    if (problem.status === 401) headers['www-authenticate'] ??= bearerChallenge();
    for (const [name, value] of Object.entries(headers)) {
      httpAdapter.setHeader(response, name, value);
    }
    httpAdapter.setHeader(response, 'content-type', 'application/problem+json');
    httpAdapter.reply(response, body, problem.status);
  }

  private toProblem(exception: unknown): ProblemException {
    // `instanceof` can't know the code, but the constructor only took a listed one.
    if (exception instanceof ProblemException) return exception as ProblemException;
    if (isBodyTooLarge(exception)) return requestTooLarge;
    if (exception instanceof HttpException && exception.getStatus() < 500) {
      return fromHttpException(exception);
    }
    // The cause chain's types and cleaned messages, e.g. the database's reason under a Drizzle
    // "Failed query", and the frames: never the query's values or the database's detail (ADR 0130).
    this.logger.error(`Unexpected error: ${errorText(exception)}`, errorFrames(exception));
    return internalError;
  }
}
