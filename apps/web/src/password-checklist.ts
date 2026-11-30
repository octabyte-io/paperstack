import type { RuleCheck } from '@paperstack/ui/components/rule-checklist';
import { type Banner, troubleBanner } from './form-problem';

// What both new-password forms share: setting one with a reset link, and changing it signed in.

/** What a new-password checklist compares a new password with, besides its length. */
export interface ChecklistContext {
  /** The user's email: the password must not be it. */
  email: string;
  /** The current password, when the user typed it (changing it while signed in). */
  current?: string;
}

/** NFKC-normalized, as the api compares passwords. */
const nfkc = (text: string) => text.normalize('NFKC');

/** Ignoring case after NFKC, as the api compares a password with the email. */
const sameIgnoringCase = (a: string, b: string) => nfkc(a).toLowerCase() === nfkc(b).toLowerCase();

/**
 * The live checklist under a new-password field, ticking as the user types: at least 12
 * characters (counted as the api counts them) and not their email, plus different from the current
 * one when that is known. Only a hint: the api is the judge (it alone knows the common passwords),
 * and nothing is ticked while the box is empty.
 */
export function passwordChecklist(password: string, context: ChecklistContext): RuleCheck[] {
  const typed = password !== '';
  // Code points, as the api counts them: an emoji is one character, not two.
  const length = Array.from(nfkc(password)).length;
  const rules = [
    { label: 'At least 12 characters', met: length >= 12 },
    { label: 'Not your email', met: typed && !sameIgnoringCase(password, context.email) },
  ];
  if (context.current !== undefined) {
    rules.push({
      label: 'Different from your current one',
      met: typed && nfkc(password) !== nfkc(context.current),
    });
  }
  return rules;
}

/**
 * Saving a new password went wrong on the server's side, it didn't answer, or it refused too many
 * requests (`body`, its answer).
 */
export const passwordNotChanged = (body?: unknown): Banner =>
  troubleBanner("The password wasn't changed", body);
