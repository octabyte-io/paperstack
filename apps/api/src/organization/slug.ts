import { randomInt } from 'node:crypto';
import { z } from 'zod';

// The slug rules: the organization's short, web-friendly name. The database checks the format
// too (see the organizations table); the reserved words are checked here only.

export const slugMinLength = 3;
export const slugMaxLength = 50;
/** Lowercase letters, digits and single dashes between them (no leading, trailing or double dash). */
export const slugPattern = '^[a-z0-9]+(-[a-z0-9]+)*$';

const reservedSlugs = new Set([
  'admin',
  'api',
  'app',
  'www',
  'settings',
  'login',
  'setup',
  'cloud',
  'help',
  'support',
  'status',
  'mail',
]);

const lengthMessage = `Use ${String(slugMinLength)} to ${String(slugMaxLength)} characters.`;

/**
 * A slug someone chose: the slug rules, reserved words included. One message per broken rule,
 * checked in order (length, then characters, then reserved words).
 */
export const Slug = z
  .string()
  .min(slugMinLength, { message: lengthMessage, abort: true })
  .max(slugMaxLength, { message: lengthMessage, abort: true })
  .regex(new RegExp(slugPattern), {
    message: 'Use lowercase letters, numbers and single dashes, with no dash at the start or end.',
    abort: true,
  })
  .refine((slug) => !reservedSlugs.has(slug), {
    message: 'This slug is reserved. Choose another.',
  });

const fallbackAlphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
const fallbackLength = 6;

const trimDashes = (text: string) => text.replace(/^-+|-+$/g, '');

/**
 * Makes a slug from an organization name: accented letters to plain ones, lowercase, each run of
 * any other characters to one dash, cut to the longest allowed. A result that is too short or
 * reserved (an Arabic-only or emoji-only name, "AB", "Admin") falls back to a random slug.
 */
export function slugFromName(name: string): string {
  const plain = name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
  const slug = trimDashes(trimDashes(plain.replace(/[^a-z0-9]+/g, '-')).slice(0, slugMaxLength));
  return slug.length < slugMinLength || reservedSlugs.has(slug) ? randomSlug() : slug;
}

/** `org-` plus 6 random lowercase letters and digits, such as `org-k3x9p2`. */
export function randomSlug(): string {
  const picks = Array.from(
    { length: fallbackLength },
    () => fallbackAlphabet[randomInt(fallbackAlphabet.length)],
  );
  return `org-${picks.join('')}`;
}
