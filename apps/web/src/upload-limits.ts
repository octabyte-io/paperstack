import { formatSize } from '@/document-format';
import type { components } from '@/lib/api/schema.gen';

/** What an upload may hold, from `GET /api/v1/uploads/limits`. */
export type UploadLimits = components['schemas']['UploadLimits'];
/** The types an upload may be, or `null` when any file is allowed. */
type AllowedTypes = UploadLimits['allowedTypes'];
type AllowedType = components['schemas']['AllowedType'];

/** How many type names the empty-page hint shows before "and N more". */
const hintNames = 5;

/** A type's name for people: its main extension in capitals (JPG for jpg and jpeg). */
const nameOf = (type: AllowedType) => (type.extensions[0] ?? type.mimeType).toUpperCase();

/** The allowed types for people, in the order the api gives: "PDF, JPG, PNG". */
export function allowedTypesPhrase(allowedTypes: readonly AllowedType[]): string {
  return allowedTypes.map(nameOf).join(', ');
}

/**
 * The empty Documents page's hint of what may be uploaded: "PDF, JPG, PNG, GIF, WEBP and 15 more
 * · up to 100 MB", or "Any file · up to 100 MB" when any file is allowed.
 */
export function uploadHint({ maxSizeBytes, allowedTypes }: UploadLimits): string {
  const size = `up to ${formatSize(maxSizeBytes)}`;
  if (allowedTypes === null) return `Any file · ${size}`;
  const shown = allowedTypesPhrase(allowedTypes.slice(0, hintNames));
  const more = allowedTypes.length - hintNames;
  return more > 0 ? `${shown} and ${String(more)} more · ${size}` : `${shown} · ${size}`;
}

/** The file picker's `accept`: every allowed extension and MIME type, or unset when any file is. */
export function pickerAccept(allowedTypes: AllowedTypes): string | undefined {
  return allowedTypes
    ?.flatMap(({ mimeType, extensions }) => [
      ...extensions.map((extension) => `.${extension}`),
      mimeType,
    ])
    .join(',');
}
