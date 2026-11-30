/** True when the error, or one it wraps, is Postgres refusing a duplicate in the given unique index. */
export function violates(error: unknown, constraint: string): boolean {
  for (let cause = error; cause instanceof Error; cause = cause.cause) {
    if ('code' in cause && cause.code === '23505' && 'constraint' in cause) {
      return cause.constraint === constraint;
    }
  }
  return false;
}

/** True when the error, or one it wraps, is Postgres failing with the error code `code`. */
export function failsWith(error: unknown, code: string): boolean {
  for (let cause = error; cause instanceof Error; cause = cause.cause) {
    if ('code' in cause && cause.code === code) return true;
  }
  return false;
}
