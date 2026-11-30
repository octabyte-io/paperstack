import { STATUS_CODES } from 'node:http';
import { applyDecorators, HttpCode, HttpStatus, SerializeOptions } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import type { z } from 'zod';
import { problemContent } from './problem.js';

/**
 * Declares what a route answers on success: the status and the response schema. The schema both
 * filters the output (anything undeclared, like a password hash, is stripped) and documents it.
 */
export function Responds(schema: z.ZodType, status: HttpStatus = HttpStatus.OK) {
  return applyDecorators(
    HttpCode(status),
    SerializeOptions({ schema }),
    ApiResponse({ status, description: STATUS_CODES[status] ?? '', standardSchema: schema }),
  );
}

/** Declares a route that answers `204 No Content`: success with nothing to say. */
export function RespondsNoContent() {
  return applyDecorators(
    HttpCode(HttpStatus.NO_CONTENT),
    ApiResponse({ status: HttpStatus.NO_CONTENT, description: 'No Content' }),
  );
}

/**
 * Declares a braked route's `429`: `description` says what was counted and the problem code, and
 * the `retry-after` header says how many seconds the pause has left. On a controller, it covers
 * every route.
 */
export function RespondsTooManyAttempts(description: string) {
  return ApiResponse({
    status: HttpStatus.TOO_MANY_REQUESTS,
    description,
    headers: {
      'retry-after': {
        description: 'Seconds until tries are let through again',
        schema: { type: 'integer' },
      },
    },
    content: problemContent,
  });
}
