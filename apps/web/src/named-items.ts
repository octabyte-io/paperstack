// Words and keys shared by the lists of named things: tags, fields, folders and users.

/** What a key pressed in a name box (a tag's or a field's) does: Enter saves, Esc cancels, anything else types. */
export function editorKey(key: string): 'save' | 'cancel' | undefined {
  if (key === 'Enter') return 'save';
  if (key === 'Escape') return 'cancel';
  return undefined;
}

/** A name (a tag's, a field's, or one searched for) as the api reads it: spaces trimmed at both ends and every run inside squeezed to one. */
export const tidyName = (typed: string): string => typed.replace(/\s+/gu, ' ').trim();

/** A number of documents in words: "1 document", "6 documents". */
export const documentsCount = (count: number): string =>
  `${String(count)} ${count === 1 ? 'document' : 'documents'}`;

/** How many documents carry something (a tag, a field value, a folder), in words: "No documents", "1 document", "12 documents". */
export function documentCountLabel(count: number): string {
  return count === 0 ? 'No documents' : documentsCount(count);
}
