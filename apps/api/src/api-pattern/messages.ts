import { z } from 'zod';

function characters(count: number | bigint): string {
  return count === 1 ? '1 character' : `${String(count)} characters`;
}

/**
 * Short, human-friendly English for Zod's built-in checks, which web may show as-is. A message
 * given in a schema itself always wins; anything not covered here keeps Zod's own wording.
 */
const friendlyMessage: z.core.$ZodErrorMap = (issue) => {
  // An empty string (after any trimming) fails a length or format check: it was left out.
  if (issue.input === '' && (issue.code === 'too_small' || issue.code === 'invalid_format')) {
    return 'Required.';
  }
  switch (issue.code) {
    case 'invalid_type':
      return issue.input === undefined ? 'Required.' : `Must be a ${issue.expected}.`;
    case 'too_small':
      if (issue.origin === 'string') return `Must be at least ${characters(issue.minimum)}.`;
      return undefined;
    case 'too_big':
      if (issue.origin === 'string') return `Must be at most ${characters(issue.maximum)}.`;
      return undefined;
    case 'invalid_format':
      return issue.format === 'email' ? 'Must be a valid email address.' : 'Has the wrong format.';
    default:
      return undefined;
  }
};

z.config({ customError: friendlyMessage });
