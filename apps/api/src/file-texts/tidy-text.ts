import { tidyPlainText } from '@paperstack/document-rules';
import { csvType } from './text-types.js';

/** The separator a CSV's cells are joined with in its file text. */
export const cellSeparator = ' · ';

/**
 * Tidies text read from a file of stored type `mimeType` before it is saved and indexed: a CSV
 * becomes one row per line (header row first), its cells joined by " · " without their quotes;
 * then it is tidied as plain text (see `tidyPlainText`), so it never holds a control character
 * other than a line break.
 */
export function tidyText(text: string, mimeType: string): string {
  const lines = text.replace(/\r\n?/g, '\n');
  return tidyPlainText(mimeType === csvType ? csvRows(lines) : lines);
}

/** The separator a CSV uses: the one of `,`, `;` and tab found most in its first line. */
function separatorOf(csv: string): string {
  const end = csv.indexOf('\n');
  const firstLine = end === -1 ? csv : csv.slice(0, end);
  const counts = [',', ';', '\t'].map((separator) => ({
    separator,
    count: firstLine.split(separator).length,
  }));
  return counts.reduce((best, next) => (next.count > best.count ? next : best)).separator;
}

/**
 * A CSV's rows, one per line, cells joined by " · ": quotes around a cell are dropped (a doubled
 * quote inside one is one quote), and line breaks inside a quoted cell become spaces.
 */
function csvRows(csv: string): string {
  const separator = separatorOf(csv);
  const rows: string[] = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  for (let at = 0; at < csv.length; at++) {
    const char = csv.charAt(at);
    if (quoted) {
      if (char === '"' && csv.charAt(at + 1) === '"') {
        cell += '"';
        at++;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char === '\n' ? ' ' : char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === separator) {
      cells.push(cell.trim());
      cell = '';
    } else if (char === '\n') {
      cells.push(cell.trim());
      rows.push(cells.join(cellSeparator));
      cells = [];
      cell = '';
    } else {
      cell += char;
    }
  }
  if (cell !== '' || cells.length > 0) rows.push([...cells, cell.trim()].join(cellSeparator));
  return rows.join('\n');
}
