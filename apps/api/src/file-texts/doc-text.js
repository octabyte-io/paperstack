// The text of an old Word DOC (Word 97 to 2003), read by `word-extractor`. Plain JavaScript, run
// inside the file text reader's process, whose limits it shares.
import WordExtractor from 'word-extractor';

/**
 * The document text of an old Word DOC: its body, then its footnotes, endnotes, headers, footers
 * and text boxes, each part ended by a blank line. Comments are left out, as tracked deletions are
 * by `word-extractor` itself. Rejects when the file is not a Word document it can read.
 * @param {Buffer} file
 * @returns {Promise<string>}
 */
export async function docText(file) {
  const document = await new WordExtractor().extract(file);
  const parts = [
    document.getBody(),
    document.getFootnotes(),
    document.getEndnotes(),
    document.getHeaders(),
    document.getTextboxes(),
  ];
  return parts
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .join('\n\n');
}
