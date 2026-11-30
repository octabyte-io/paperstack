import { describe, expect, it } from 'vitest';
import {
  serverTroubleText,
  tooManyRequestsText,
  tooManySearchesText,
  secondsToWait,
  troubleText,
  waitWords,
} from './form-problem';

describe('the message for an unexpected error on the api', () => {
  const internalError = {
    type: 'about:blank',
    title: 'Internal Server Error',
    status: 500,
    code: 'internal_error',
    detail: 'Something went wrong on our side. Please try again.',
    requestId: '1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed',
  };

  it('shows the request id as a short reference', () => {
    expect(troubleText(internalError)).toBe(`${serverTroubleText} Reference: 1b9d6bcd`);
    expect(troubleText(internalError, "Tags couldn't be listed.")).toBe(
      "Tags couldn't be listed. Reference: 1b9d6bcd",
    );
  });

  it('shows no reference when the api gave no id, or for any other answer', () => {
    expect(troubleText({ ...internalError, requestId: undefined })).toBe(serverTroubleText);
    expect(troubleText({ ...internalError, status: 403, code: 'not_allowed' })).toBe(
      serverTroubleText,
    );
    expect(troubleText(undefined)).toBe(serverTroubleText);
  });
});

describe('the "Too many requests" message, from the api\'s Retry-After header', () => {
  it('says the wait in seconds under a minute', () => {
    expect(tooManyRequestsText('1')).toBe('Too many requests. Try again in 1 second.');
    expect(tooManyRequestsText('12')).toBe('Too many requests. Try again in 12 seconds.');
    expect(tooManyRequestsText('59')).toBe('Too many requests. Try again in 59 seconds.');
  });

  it('says whole minutes, rounded up, from 60 seconds', () => {
    expect(tooManyRequestsText('60')).toBe('Too many requests. Try again in 1 minute.');
    expect(tooManyRequestsText('61')).toBe('Too many requests. Try again in 2 minutes.');
    expect(tooManyRequestsText('600')).toBe('Too many requests. Try again in 10 minutes.');
  });

  it('says "in a moment" when the header is missing or not a wait in seconds', () => {
    for (const header of [null, '', 'soon', '-5', '0', 'Wed, 21 Oct 2026 07:28:00 GMT'])
      expect(tooManyRequestsText(header)).toBe('Too many requests. Try again in a moment.');
  });

  it('rounds a part second up', () => {
    expect(tooManyRequestsText('2.4')).toBe('Too many requests. Try again in 3 seconds.');
  });

  it('words a refused search its own way', () => {
    expect(tooManySearchesText('8')).toBe('Too many searches right now. Try again in 8 seconds.');
    expect(tooManySearchesText(null)).toBe('Too many searches right now. Try again in a moment.');
  });

  it('reads the wait as whole seconds for a countdown, or none without a usable header', () => {
    expect(secondsToWait('3')).toBe(3);
    expect(secondsToWait('2.1')).toBe(3);
    expect(secondsToWait('junk')).toBeUndefined();
    expect(secondsToWait(null)).toBeUndefined();
  });

  it('words a wait in seconds for a countdown, minutes from 60 seconds', () => {
    expect(waitWords(1)).toBe('1 second');
    expect(waitWords(45)).toBe('45 seconds');
    expect(waitWords(60)).toBe('1 minute');
    expect(waitWords(121)).toBe('3 minutes');
  });
});
