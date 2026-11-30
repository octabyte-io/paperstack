import { z } from 'zod';

/** Characters counted as Postgres counts them (code points), so the database limit always holds. */
export const atMost = (max: number) =>
  z
    .string()
    .refine(
      (value) => Array.from(value).length <= max,
      `Must be at most ${String(max)} characters.`,
    );

/** Text with spaces trimmed at both ends and every run of spaces inside squeezed to one. */
export const squeezed = z.string().transform((value) => value.replace(/\s+/gu, ' ').trim());

/** Characters that break a line: control characters and line or paragraph separators. */
const lineBreak = /[\p{Cc}\u2028\u2029]/u;

/** Text on one line: no control characters and no line or paragraph separators. */
export const oneLine = z
  .string()
  .refine((value) => !lineBreak.test(value), 'Must be one line of text.');

/** Spaces trimmed at both ends; a line break there stays, for {@link oneLine} to refuse. */
export const spacesTrimmed = z
  .string()
  .transform((value) => value.replace(/^[^\S\p{Cc}\u2028\u2029]+|[^\S\p{Cc}\u2028\u2029]+$/gu, ''));
