/** What every email PaperStack sends is made of. */
export interface EmailContent {
  organizationName: string;
  /** The public address (ADR 0012), shown in the footer. */
  publicUrl: string;
  heading: string;
  /** One to four short paragraphs. */
  paragraphs:
    [string] | [string, string] | [string, string, string] | [string, string, string, string];
  /** The one thing the email asks the reader to do. */
  button: { text: string; link: string };
}

/** A time as people read it in an email, such as "1 March 2026, 09:05 UTC". */
export function utcDateTime(time: Date): string {
  const date = time.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
  return `${date}, ${time.toISOString().slice(11, 16)} UTC`;
}

const escapes: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** Makes a value safe to put in HTML text or a quoted attribute: names are typed by people. */
const escape = (value: string) =>
  value.replace(/[&<>"']/g, (character) => escapes[character] ?? '');

// Inline styles only, light only: mail apps ignore or break style sheets and dark-mode rules.
const page = 'margin:0;padding:24px 12px;background:#f3f4f6;';
const card =
  'max-width:560px;margin:0 auto;padding:32px;background:#ffffff;border-radius:8px;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#111827;';
const organizationStyle = 'margin:0 0 24px;font-size:14px;font-weight:600;color:#374151;';
const headingStyle = 'margin:0 0 16px;font-size:22px;line-height:1.3;color:#111827;';
const paragraphStyle = 'margin:0 0 16px;font-size:16px;line-height:1.5;color:#111827;';
const buttonStyle =
  'display:inline-block;margin:8px 0 24px;padding:12px 20px;background:#2563eb;border-radius:6px;color:#ffffff;font-size:16px;font-weight:600;text-decoration:none;';
const fallbackStyle = 'margin:0 0 4px;font-size:13px;color:#4b5563;';
const linkStyle = 'margin:0 0 24px;font-size:13px;word-break:break-all;color:#2563eb;';
const footerStyle =
  'margin:0;padding-top:16px;border-top:1px solid #e5e7eb;font-size:12px;line-height:1.5;color:#6b7280;';

/**
 * The shared look of every email: the organization's name, a heading, the paragraphs, one button
 * with its link written out for when the button doesn't work, and a footer. Gives the same content
 * as HTML and as plain text.
 */
export function emailLayout(content: EmailContent): { text: string; html: string } {
  const { organizationName, publicUrl, heading, paragraphs, button } = content;
  const footer = `Sent by PaperStack for ${organizationName}.`;
  const text = [
    organizationName,
    '',
    heading,
    '',
    ...paragraphs.flatMap((paragraph) => [paragraph, '']),
    `${button.text}:`,
    button.link,
    '',
    '--',
    footer,
    publicUrl,
    '',
  ].join('\n');
  const html = [
    '<!doctype html>',
    '<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>',
    `<body style="${page}"><div style="${card}">`,
    `<p style="${organizationStyle}">${escape(organizationName)}</p>`,
    `<h1 style="${headingStyle}">${escape(heading)}</h1>`,
    ...paragraphs.map((paragraph) => `<p style="${paragraphStyle}">${escape(paragraph)}</p>`),
    `<a href="${escape(button.link)}" style="${buttonStyle}">${escape(button.text)}</a>`,
    `<p style="${fallbackStyle}">Button not working? Copy this link:</p>`,
    `<p style="${linkStyle}">${escape(button.link)}</p>`,
    `<p style="${footerStyle}">${escape(footer)}<br>${escape(publicUrl)}</p>`,
    '</div></body></html>',
  ].join('\n');
  return { text, html };
}
