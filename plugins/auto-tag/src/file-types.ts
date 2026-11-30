// Which file types get which tag: a fixed list of groups, each with its name and its tag's color.
// Only the tag names can be changed, by the settings.
import type { HandlerContext } from '@octabyte-io/paperstack-plugin-sdk';

/** A group of file types that share one tag. */
export type FileGroup = 'pdf' | 'image' | 'word' | 'spreadsheet' | 'text';

/** The color a tag auto-tag creates is given: one of PaperStack's tag colors. */
export type TagColor = Awaited<ReturnType<HandlerContext['api']['tags']['create']>>['color'];

/** What auto-tag knows of a group. */
interface FileGroupFacts {
  /** Its name, also its tag's name until a setting renames it. */
  readonly label: string;
  /** The color its tag is created with when missing. */
  readonly color: TagColor;
  /** Its file types as a person names them, such as ".doc, .docx, .odt", for the rule preview. */
  readonly fileTypes: string;
}

/** Each group, in the order its settings and the rule preview list them. */
export const fileGroups: Record<FileGroup, FileGroupFacts> = {
  pdf: { label: 'PDF', color: 'red', fileTypes: '.pdf' },
  image: { label: 'Image', color: 'purple', fileTypes: 'any image' },
  word: { label: 'Word', color: 'blue', fileTypes: '.doc, .docx, .odt' },
  spreadsheet: { label: 'Spreadsheet', color: 'green', fileTypes: '.xls, .xlsx, .ods, .csv' },
  text: { label: 'Text', color: 'gray', fileTypes: '.txt, .md' },
};

/** The group of each MIME type PaperStack stores, other than images (any `image/` type). */
const groupsByType = new Map<string, FileGroup>([
  ['application/pdf', 'pdf'],
  ['application/msword', 'word'],
  ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'word'],
  ['application/vnd.oasis.opendocument.text', 'word'],
  ['application/vnd.ms-excel', 'spreadsheet'],
  ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'spreadsheet'],
  ['application/vnd.oasis.opendocument.spreadsheet', 'spreadsheet'],
  ['text/csv', 'spreadsheet'],
  ['text/plain', 'text'],
  ['text/markdown', 'text'],
]);

/** The group of a file of type `mimeType`, or `undefined` for a type auto-tag leaves untagged. */
export function fileGroupOf(mimeType: string): FileGroup | undefined {
  if (mimeType.startsWith('image/')) return 'image';
  return groupsByType.get(mimeType);
}

/** Why a file of `group` gets its tag, as auto-tag records it: "File type is PDF". */
export const reasonOf = (group: FileGroup): string => `File type is ${fileGroups[group].label}`;
