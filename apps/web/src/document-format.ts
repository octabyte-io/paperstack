const sizeUnits = ['B', 'KB', 'MB', 'GB'] as const;

/**
 * A file size for people: B, KB, MB or GB in steps of 1024, with one decimal at most and no
 * trailing ".0" (512 B, 284 KB, 1.2 MB, 100 MB).
 */
export function formatSize(bytes: number): string {
  let value = bytes;
  let unit = 0;
  while (unit < sizeUnits.length - 1 && Math.round(value * 10) / 10 >= 1024) {
    value /= 1024;
    unit += 1;
  }
  const rounded = unit === 0 ? value : Math.round(value * 10) / 10;
  return `${String(rounded)} ${sizeUnits[unit] ?? 'B'}`;
}

/** The friendly type names PaperStack shows; every other MIME type is a plain "File". */
export type TypeName = 'PDF' | 'Word' | 'Excel' | 'JPG image' | 'PNG image' | 'File';

const typeNames = new Map<string, TypeName>([
  ['application/pdf', 'PDF'],
  ['application/msword', 'Word'],
  ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'Word'],
  ['application/vnd.ms-excel', 'Excel'],
  ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Excel'],
  ['image/jpeg', 'JPG image'],
  ['image/png', 'PNG image'],
]);

/** A friendly type name for a document's MIME type (as the api stores it: lowercase, no parameters). */
export function typeName(mimeType: string): TypeName {
  return typeNames.get(mimeType) ?? 'File';
}
