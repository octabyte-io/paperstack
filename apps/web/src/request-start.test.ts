import { EventEmitter } from 'node:events';
import type { IncomingHttpHeaders } from 'node:http';
import { describe, expect, it } from 'vitest';
import { startRequest } from './request-start';
import { readTrustedProxies } from './trusted-proxies';
import type { LogFields } from './web-log';

const read = readTrustedProxies(undefined);
if (!read.ok) throw new Error(read.problem);
const trusts = read.trusts;

/** Our request id's shape: a lowercase UUID, as the api takes it. */
const ourId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Starts one request through the hook; `end` closes its answer with `status`. */
function start(url: string, headers: IncomingHttpHeaders = {}) {
  const lines: LogFields[] = [];
  const request = {
    method: 'GET',
    url,
    headers: { host: 'web:3000', ...headers } as IncomingHttpHeaders,
    socket: { remoteAddress: '172.18.0.1' },
  };
  const answer = Object.assign(new EventEmitter(), { statusCode: 200 });
  startRequest(request, answer, trusts, (_level, _context, _message, fields) => lines.push(fields));
  return {
    headers: request.headers,
    lines,
    end: (status: number) => {
      answer.statusCode = status;
      answer.emit('close');
    },
  };
}

describe('the request-start hook', () => {
  it.each([
    ['missing', undefined],
    ['one of ours', '1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed'],
    ['malformed', 'planted id'],
    ['overlong', `1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed${'0'.repeat(5000)}`],
  ])("always replaces a visitor's X-Request-Id (%s) with a fresh one", (_case, sent) => {
    const first = start('/documents', sent === undefined ? {} : { 'x-request-id': sent });
    const second = start('/documents', sent === undefined ? {} : { 'x-request-id': sent });

    expect(first.headers['x-request-id']).toMatch(ourId);
    expect(first.headers['x-request-id']).not.toBe(sent);
    expect(second.headers['x-request-id']).not.toBe(first.headers['x-request-id']);
  });

  it('logs one line when a page’s answer ends: method, path without its query, status and duration, under the id', () => {
    const page = start('/search?q=lease');

    expect(page.lines).toEqual([]);
    page.end(307);

    expect(page.lines).toEqual([
      {
        requestId: page.headers['x-request-id'],
        method: 'GET',
        path: '/search',
        status: 307,
        durationMs: expect.any(Number) as unknown,
      },
    ]);
  });

  it.each([
    '/api/v1/documents?q=a',
    '/api',
    '/_next/static/chunks/app.js',
    '/favicon.ico',
    '/logo.svg',
    '/photo.JPG',
  ])('logs nothing for %s', (url) => {
    const request = start(url);

    request.end(200);

    expect(request.lines).toEqual([]);
    expect(request.headers['x-request-id']).toMatch(ourId);
  });
});
