import { describe, expect, it } from 'vitest';
import { answeredOutcome, sentShare, uploadAddress } from './upload-outcome';

describe('how much of an upload is sent', () => {
  it('is the share of the body sent so far', () => {
    expect(sentShare({ lengthComputable: true, loaded: 256, total: 1024 })).toBe(0.25);
  });

  it('is unknown while the browser does not know the body size', () => {
    expect(sentShare({ lengthComputable: false, loaded: 256, total: 0 })).toBeUndefined();
  });

  it('is unknown for an empty body', () => {
    expect(sentShare({ lengthComputable: true, loaded: 0, total: 0 })).toBeUndefined();
  });
});

describe('the outcome of an answered upload', () => {
  it('carries the status and the JSON body', () => {
    expect(answeredOutcome(201, '{"id":"d1","name":"a.pdf"}')).toEqual({
      kind: 'answered',
      status: 201,
      body: { id: 'd1', name: 'a.pdf' },
    });
  });

  it('has no body when the answer is not JSON', () => {
    expect(answeredOutcome(502, '<html>Bad gateway</html>')).toEqual({
      kind: 'answered',
      status: 502,
      body: undefined,
    });
  });

  it('has no body when the answer is empty', () => {
    expect(answeredOutcome(500, '')).toEqual({ kind: 'answered', status: 500, body: undefined });
  });

  it("keeps the answer's Retry-After header, which says how long a refused upload waits", () => {
    expect(
      answeredOutcome(429, '{"code":"rate_limited","detail":"Too many requests."}', '7'),
    ).toEqual({
      kind: 'answered',
      status: 429,
      body: { code: 'rate_limited', detail: 'Too many requests.' },
      retryAfter: '7',
    });
  });
});

describe('where an upload is sent', () => {
  it('names the folder it goes into in the address', () => {
    expect(uploadAddress('0190a1b2-c3d4-7e5f-8a9b-000000000001')).toBe(
      '/api/v1/documents?folder=0190a1b2-c3d4-7e5f-8a9b-000000000001',
    );
  });

  it('sends an upload at the top without a folder', () => {
    expect(uploadAddress(undefined)).toBe('/api/v1/documents');
  });
});
