import {
  HttpStatus,
  StandardSchemaValidationPipe,
  type StandardSchemaValidationPipeOptions,
} from '@nestjs/common';
import './messages.js';
import { type FieldError, ProblemException } from './problem.js';

type Issue = Parameters<
  NonNullable<StandardSchemaValidationPipeOptions['exceptionFactory']>
>[0][number];

function dottedPath(path: Issue['path']): string[] {
  return (path ?? []).map((segment) => String(typeof segment === 'object' ? segment.key : segment));
}

/** One field error per issue; an unknown-fields issue becomes one error per unknown field. */
function toFieldErrors(issue: Issue): FieldError[] {
  const path = dottedPath(issue.path);
  if ('code' in issue && issue.code === 'unrecognized_keys' && 'keys' in issue) {
    return (issue.keys as string[]).map((key) => ({
      field: [...path, key].join('.'),
      message: 'Unknown field.',
    }));
  }
  return [{ field: path.join('.'), message: issue.message }];
}

/**
 * The 400 `validation_failed` problem listing every bad field at once. Features use it too for a
 * field the schema can't check (say, an email already taken), so the wording stays the same.
 */
export function validationFailed(errors: FieldError[]): ProblemException {
  const count = errors.length === 1 ? 'One field needs' : `${String(errors.length)} fields need`;
  return new ProblemException(HttpStatus.BAD_REQUEST, 'validation_failed', `${count} fixing.`, {
    errors,
  });
}

/** Checks every input that declares a schema (`@Body({ schema })`, `@Param`, `@Query`). */
export function createValidationPipe(): StandardSchemaValidationPipe {
  return new StandardSchemaValidationPipe({
    exceptionFactory: (issues) => validationFailed(issues.flatMap(toFieldErrors)),
  });
}
