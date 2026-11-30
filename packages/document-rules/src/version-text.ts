// How a version's words are tidied and cut before they are kept, so the api and the plugin SDK's
// test environment keep a plugin's text the same way (ADR 0027, ADR 0116).

/**
 * `text` tidied as plain text: line breaks as `\n`; words split over two lines with a hyphen are
 * joined (`termi-` + `nation`); NFKC turns ligatures such as "ﬁ" into plain letters; odd font
 * characters (private-use ones, and characters that could not be decoded) become "•"; control
 * characters are dropped (line breaks kept, tabs and page breaks as spaces and lines); runs of
 * spaces become one. The result never holds a control character other than a line break.
 */
export const tidyPlainText = (text: string): string =>
  text
    .replace(/\r\n?/gu, '\n')
    .replace(/(\p{L})-\n[^\S\n]*(\p{Ll})/gu, '$1$2')
    .normalize('NFKC')
    .replace(/[\p{Co}�]/gu, '•')
    .replace(/[\f\v]/gu, '\n')
    .replace(/\t/gu, ' ')
    .replace(/[^\P{Cc}\n]/gu, '')
    .replace(/[^\S\n]+/gu, ' ')
    .replace(/ ?\n ?/gu, '\n')
    .trim();

/** The first `length` characters of `text`, never splitting a character written as two halves. */
export function firstCharacters(text: string, length: number): string {
  if (text.length <= length) return text;
  const end = /[\uDC00-\uDFFF]/u.test(text.charAt(length)) ? length - 1 : length;
  return text.slice(0, end);
}
