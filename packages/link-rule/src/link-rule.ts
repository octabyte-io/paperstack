import { z } from 'zod';

// The one link rule, shared so the api (the judge) and the web (the message while typing) can never
// disagree on which addresses a link field takes and how they are saved.

/** The most characters a saved link may have, counted after `https://` is added. */
export const linkMaxLength = 2000;

/** Why a link is refused, unless it is only too long. */
export const linkMessage =
  'Enter a web address starting with http:// or https://, like https://example.com.';

const tooLongMessage = `This link is too long (max ${linkMaxLength.toLocaleString('en-US')} characters).`;

/** A scheme at the start, such as `https:` or `mailto:`; a dot never is one, so `acme.com:8080` isn't. */
const scheme = /^[a-z][a-z\d+-]*:/iu;

/** A web address: `http://` or `https://` in any case, a host, and no spaces or control characters. */
const webAddress = /^https?:\/\/[^\s/?#\\]+[^\s\p{Cc}]*$/iu;

/**
 * A link as typed, turned into the full address saved and shown: spaces trimmed at both ends, and
 * `https://` added when there is no scheme but a dot and no spaces (`acme.com/docs`). Only `http`
 * and `https` are taken, for any host (internal names and IP addresses too), up to 2,000
 * characters.
 */
export const linkRule = z.string().transform((typed, context) => {
  const trimmed = typed.trim();
  const bare = !scheme.test(trimmed);
  const full = bare ? `https://${trimmed}` : trimmed;
  if ((bare && !trimmed.includes('.')) || !webAddress.test(full) || !URL.canParse(full)) {
    context.addIssue({ code: 'custom', message: linkMessage });
    return z.NEVER;
  }
  if (Array.from(full).length > linkMaxLength) {
    context.addIssue({ code: 'custom', message: tooLongMessage });
    return z.NEVER;
  }
  return full;
});
