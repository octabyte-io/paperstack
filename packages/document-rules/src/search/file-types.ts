import { z } from 'zod';

// The file types `type:` takes: the names the documents list's Type column shows (and the file
// extensions people know for them), or an exact MIME type.

const word = [
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
];
const excel = [
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
];

/** Any picture: a MIME type ending in `/*` stands for every subtype. */
const anyImage = 'image/*';

/** The MIME types each type name stands for, by its name in lowercase. */
const typeNames = new Map<string, readonly string[]>([
  ['pdf', ['application/pdf']],
  ['word', word],
  ['doc', word],
  ['docx', word],
  ['excel', excel],
  ['xls', excel],
  ['xlsx', excel],
  ['jpg', ['image/jpeg']],
  ['jpeg', ['image/jpeg']],
  ['png', ['image/png']],
  ['image', [anyImage]],
]);

/** An exact MIME type, as the api stores it: lowercase type and subtype, no parameters. */
const MimeType = z
  .string()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/u);

/**
 * The MIME types the type name or exact MIME type `typed` stands for, ignoring case; `undefined`
 * when it is neither.
 */
export function mimeTypesOf(typed: string): readonly string[] | undefined {
  const named = typeNames.get(typed.toLowerCase());
  if (named !== undefined) return named;
  const exact = MimeType.safeParse(typed);
  return exact.success ? [exact.data] : undefined;
}

/** Every type name `type:` takes (`pdf`, `word`, `image`, ...), to guess a misspelled one from. */
export const fileTypeNames: readonly string[] = [...typeNames.keys()];
