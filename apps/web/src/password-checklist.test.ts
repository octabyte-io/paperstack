import { describe, expect, it } from 'vitest';
import { passwordChecklist } from './password-checklist';

describe('the live password checklist', () => {
  const email = 'Ann@Example.com';

  it('ticks nothing while the box is empty', () => {
    expect(passwordChecklist('', { email })).toEqual([
      { label: 'At least 12 characters', met: false },
      { label: 'Not your email', met: false },
    ]);
  });

  it('ticks both for a long password that is not the email', () => {
    expect(passwordChecklist('a quiet river at dawn', { email })).toEqual([
      { label: 'At least 12 characters', met: true },
      { label: 'Not your email', met: true },
    ]);
  });

  it('counts characters, not code units, as the api does', () => {
    expect(passwordChecklist('🙂'.repeat(11), { email })[0]?.met).toBe(false);
    expect(passwordChecklist('🙂'.repeat(12), { email })[0]?.met).toBe(true);
  });

  it('unticks "Not your email" for the email in any case', () => {
    expect(passwordChecklist('ann@EXAMPLE.com', { email })).toEqual([
      { label: 'At least 12 characters', met: true },
      { label: 'Not your email', met: false },
    ]);
  });

  it('adds "Different from your current one" when the current password is known', () => {
    const current = 'the old sentence here';
    expect(passwordChecklist(current, { email, current })[2]).toEqual({
      label: 'Different from your current one',
      met: false,
    });
    expect(passwordChecklist('a new sentence here', { email, current })[2]?.met).toBe(true);
  });

  it('compares with the current password after NFKC, as the api does', () => {
    // The "ﬁ" ligature is "fi" once NFKC-normalized.
    const current = 'the ﬁne old sentence';
    expect(passwordChecklist('the fine old sentence', { email, current })[2]?.met).toBe(false);
  });
});
