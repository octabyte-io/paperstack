// The readers of emails (EML) and web pages (HTML), for the file text reader. Plain JavaScript, run
// inside the file text reader's process.
import { convert } from 'html-to-text';
import PostalMime from 'postal-mime';

/** How a web page becomes text: its visible text only, a space after each table cell, no wrap. */
const htmlOptions = {
  wordwrap: false,
  selectors: [
    // A link shows its words; its address is not seen.
    { selector: 'a', options: { ignoreHref: true } },
    // A picture is not text, and its alternative text is not seen.
    { selector: 'img', format: 'skip' },
    { selector: 'template', format: 'skip' },
    // Headings and header cells keep their capitals as written.
    ...['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].map((selector) => ({
      selector,
      options: { uppercase: false },
    })),
    { selector: 'tr', format: 'block', options: { leadingLineBreaks: 1, trailingLineBreaks: 1 } },
    { selector: 'td', format: 'cell' },
    { selector: 'th', format: 'cell' },
  ],
  formatters: {
    /**
     * A table cell: its text, then a space, so cells side by side stay apart.
     * @type {import('html-to-text').FormatCallback}
     */
    cell: (element, walk, builder) => {
      walk(element.children, builder);
      builder.addInline(' ');
    },
  },
};

/**
 * The visible text of a web page: scripts and styles are dropped (`html-to-text` leaves them out).
 * @param {string} html
 * @returns {string}
 */
function visibleText(html) {
  return convert(html, htmlOptions);
}

/**
 * The text of a web page (HTML) file, written as UTF-8 (the upload check stores HTML only then).
 * @param {Buffer} file
 * @returns {string}
 */
export function htmlText(file) {
  return visibleText(file.toString('utf8'));
}

/**
 * One address as written in an email: `Name <address>`, or a group's name and its members.
 * @param {import('postal-mime').Address} address
 * @returns {string}
 */
function addressText(address) {
  if (address.group) return `${address.name}: ${address.group.map(addressText).join(', ')}`;
  return address.name ? `${address.name} <${address.address}>` : address.address;
}

/**
 * The text of an email (EML): its Subject, From, To, Cc and Date lines, the names of its
 * attachments, then its body; the body's HTML part, through `html-to-text`, when it has no text
 * part. The words inside attachments are never read; a forwarded email counts as an attachment.
 * Email marks (quoted lines, signatures) are kept as they come.
 * @param {Buffer} file
 * @returns {Promise<string>}
 */
export async function emailText(file) {
  const email = await PostalMime.parse(file, { forceRfc822Attachments: true });
  const date = email.headers.find((header) => header.key === 'date')?.value ?? email.date;
  /** @type {[string, string | undefined][]} */
  const headers = [
    ['Subject', email.subject],
    ['From', email.from && addressText(email.from)],
    ['To', email.to?.map(addressText).join(', ')],
    ['Cc', email.cc?.map(addressText).join(', ')],
    ['Date', date],
    ['Attachments', email.attachments.flatMap(({ filename }) => filename ?? []).join(', ')],
  ];
  const lines = headers.flatMap(([label, value]) => (value ? [`${label}: ${value}`] : []));
  const body = email.text ?? (email.html === undefined ? '' : visibleText(email.html));
  return `${lines.join('\n')}\n\n${body}`;
}
