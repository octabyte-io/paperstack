// Sample email (EML) and web page (HTML) files for file text tests, written here as text so no file
// is checked in. Each hides marker words that are not in its file name. Shared through
// test-files.js.
import { Buffer } from 'node:buffer';

/** The words inside the sample email's attachment, which must never be read. */
const attachmentText = 'Inside the attachment: zanzibar tangerine.\n';

/**
 * An email (EML) with a text part and an attached file. Its subject (encoded, "Grüße" and the
 * marker "pelican"), sender "Ottoline Brackenbury", recipient "Ferdinand Quill", copy to "Marisol
 * Okonkwo", date (Tuesday 6 October 2026) and body ("lighthouse" and "inventory", the body written
 * quoted-printable) all hold marker words. The attachment is named `harbour-ledger.txt`; the words
 * inside it ("zanzibar", "tangerine") must not be read.
 * @returns {Buffer}
 */
export function emailFile() {
  return mail([
    'From: Ottoline Brackenbury <ottoline@example.com>',
    'To: Ferdinand Quill <ferdinand@example.com>',
    'Cc: Marisol Okonkwo <marisol@example.com>',
    'Subject: =?UTF-8?Q?Gr=C3=BC=C3=9Fe_and_the_pelican_report?=',
    'Date: Tue, 6 Oct 2026 14:05:00 +0200',
    'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="sample-boundary"',
    '',
    '--sample-boundary',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: quoted-printable',
    '',
    'Please find the lighthouse inventory attached. Gr=C3=BC=C3=9Fe!',
    '',
    '--sample-boundary',
    'Content-Type: text/plain; name="harbour-ledger.txt"',
    'Content-Disposition: attachment; filename="harbour-ledger.txt"',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(attachmentText, 'utf8').toString('base64'),
    '',
    '--sample-boundary--',
  ]);
}

/**
 * An email (EML) whose only body is an HTML part: its visible text holds "cormorant" and
 * "Fish & chips" (an entity in the HTML), and its `<style>` the word "periwinkle", which must not
 * be read.
 * @returns {Buffer}
 */
export function htmlEmailFile() {
  return mail([
    'From: Ottoline Brackenbury <ottoline@example.com>',
    'To: Ferdinand Quill <ferdinand@example.com>',
    'Subject: Supper plans',
    'Date: Wed, 7 Oct 2026 18:00:00 +0000',
    'MIME-Version: 1.0',
    'Content-Type: text/html; charset=utf-8',
    '',
    '<html><head><style>.periwinkle { color: blue }</style></head>',
    '<body><p>The <b>cormorant</b> café serves Fish &amp; chips.</p></body></html>',
  ]);
}

/**
 * A web page (HTML) whose visible text holds "albatross", "meadowlark" (inside a link, whose
 * address holds "hrefword") and a table whose cells "Acme" and "Berlin" sit side by side. Its
 * `<script>` holds "scriptword" and its `<style>` "styleword", which must not be read.
 * @returns {Buffer}
 */
export function htmlFile() {
  return Buffer.from(
    [
      '<!doctype html>',
      '<html><head><title>Sample page</title>',
      '<style>body { font-family: styleword, sans-serif }</style>',
      '<script>const scriptword = "never shown";</script>',
      '</head><body>',
      '<h1>Seen from the albatross</h1>',
      '<p>Read more about the <a href="https://example.com/hrefword">meadowlark</a>.</p>',
      '<table><tr><th>Company</th><th>City</th></tr><tr><td>Acme</td><td>Berlin</td></tr></table>',
      '</body></html>',
      '',
    ].join('\n'),
    'utf8',
  );
}

/**
 * An email made of these lines, each ended by CRLF as mail is sent.
 * @param {readonly string[]} lines
 * @returns {Buffer}
 */
function mail(lines) {
  return Buffer.from(`${lines.join('\r\n')}\r\n`, 'utf8');
}
