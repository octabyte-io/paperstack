import { hostname } from 'node:os';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { errorReport, type ReportFacts } from './error-report.js';

// The report builder (ADR 0127): a Sentry-format event out of the allowed fields only. Marker
// values are planted everywhere an error and its request can carry them; none may come out.

const markers = {
  email: 'Quill.Marker@example.org',
  ip: '198.51.100.77',
  ipv6: '2001:db8::77',
  fileName: 'Zephyr-ledger-5521.pdf',
  folder: '/srv/private/Halcyon-folder-3817',
  title: 'Tangerine Glacier Lease',
  documentText: 'tangerine-glacier-text',
  header: 'header-marker-4410',
  cookie: 'cookie-marker-9052',
  body: 'body-marker-7731',
  query: 'query-marker-3817',
  jobData: 'job-data-marker-61b2',
  userId: '0a1b2c3d-0000-4000-8000-00000000beef',
  hostname: hostname(),
};

const facts: ReportFacts = {
  app: 'api',
  release: '1.2.3',
  environment: 'production',
  requestId: 'c0ffee00-1234-4abc-8def-0123456789ab',
  request: { method: 'POST', route: '/api/v1/documents/:id', status: 500 },
};

const at = new Date('2026-11-08T10:00:00.000Z');

/** This package's folder, which the frames are relative to. */
const place = { at, root: fileURLToPath(new URL('../', import.meta.url)) };

/** An error carrying every marker: in its message, its own fields and its cause's. */
function markedError(): Error {
  const cause = Object.assign(
    new Error(`duplicate key value violates unique constraint "${markers.title}"`),
    { detail: markers.documentText, query: markers.query },
  );
  const message =
    `Key (email)=(${markers.email}) from ${markers.ip} and ${markers.ipv6} on ${markers.hostname}` +
    ` reading ${markers.folder}/${markers.fileName}` +
    ` named '${markers.title}' at https://docs.example.com/x?q=${markers.query}` +
    `\nparams: ${markers.documentText},${markers.userId}`;
  return Object.assign(new Error(message, { cause }), {
    headers: { 'x-marker': markers.header, cookie: markers.cookie },
    body: markers.body,
    data: { jobData: markers.jobData },
    userId: markers.userId,
  });
}

const firstValue = (report: ReturnType<typeof errorReport>) => report.exception.values.at(-1);

describe('an error report', () => {
  it('holds only the allowed fields, in Sentry’s event format', () => {
    const report = errorReport(new TypeError('Cannot read properties of undefined'), facts, place);

    expect(Object.keys(report).sort()).toEqual(
      [
        'event_id',
        'timestamp',
        'platform',
        'level',
        'release',
        'environment',
        'tags',
        'exception',
      ].sort(),
    );
    expect(report).toMatchObject({
      event_id: expect.stringMatching(/^[0-9a-f]{32}$/) as string,
      timestamp: at.getTime() / 1000,
      platform: 'node',
      level: 'error',
      release: 'paperstack@1.2.3',
      environment: 'production',
      tags: {
        app: 'api',
        request_id: 'c0ffee00-1234-4abc-8def-0123456789ab',
        method: 'POST',
        route: '/api/v1/documents/:id',
        status: '500',
      },
    });
    expect(report.exception.values).toEqual([
      {
        type: 'TypeError',
        value: 'Cannot read properties of undefined',
        stacktrace: { frames: expect.any(Array) as unknown[] },
      },
    ]);
  });

  it('keeps each stack frame as file, function and line only, oldest first', () => {
    const report = errorReport(new Error('Broken'), facts, place);
    const frames = firstValue(report)?.stacktrace.frames ?? [];

    expect(frames.length).toBeGreaterThan(0);
    for (const frame of frames) {
      expect(Object.keys(frame).sort()).toEqual(['filename', 'function', 'lineno']);
      expect(frame.lineno).toBeGreaterThan(0);
    }
    expect(frames.at(-1)).toMatchObject({
      filename: 'src/error-report.test.ts',
      lineno: expect.any(Number) as number,
    });
  });

  it('carries the queue and the job id for background work, and no request', () => {
    const report = errorReport(
      new Error('Broken'),
      {
        app: 'worker',
        release: '1.2.3',
        environment: 'production',
        job: { queue: 'thumbnails', jobId: '42' },
      },
      place,
    );

    expect(report.tags).toEqual({ app: 'worker', queue: 'thumbnails', job_id: '42' });
  });

  it('tags a plugin’s failed work with the plugin and its version', () => {
    const report = errorReport(
      new Error('Broken'),
      {
        app: 'worker',
        release: '1.2.3',
        environment: 'production',
        job: { queue: 'plugin-jobs-chores', jobId: '7' },
        plugin: { name: 'chores', version: '2.0.1' },
      },
      place,
    );

    expect(report.tags).toEqual({
      app: 'worker',
      queue: 'plugin-jobs-chores',
      job_id: '7',
      plugin: 'chores',
      plugin_version: '2.0.1',
    });
  });

  it('cleans emails, IP addresses, file paths, links, quoted values and the hostname out of the message, keeping one line', () => {
    const report = errorReport(
      new Error(
        `Key (email)=(sara@acme.com) from 10.0.0.5 reading /var/lib/paperstack/files/a.pdf named "Lease" on ${hostname()}\nparams: x`,
      ),
      facts,
      place,
    );

    expect(firstValue(report)?.value).toBe(
      'Key (email)=([removed]) from [removed] reading [removed] named "[removed]" on [removed]',
    );
  });

  it('cleans bare file names out of the message', () => {
    const report = errorReport(
      new Error(`Could not read ${markers.fileName} or Notes.final.docx; the rest is fine.`),
      facts,
      place,
    );

    expect(firstValue(report)?.value).toBe(
      'Could not read [removed] or [removed]; the rest is fine.',
    );
  });

  it('keeps the error causes, cleaned, before the error itself', () => {
    const report = errorReport(markedError(), facts, place);

    expect(report.exception.values.map((value) => [value.type, value.value])).toEqual([
      ['Error', 'duplicate key value violates unique constraint "[removed]"'],
      [
        'Error',
        "Key (email)=([removed]) from [removed] and [removed] on [removed] reading [removed] named '[removed]' at [removed]",
      ],
    ]);
  });

  it('holds no marker, header, cookie, body, query string, job data, user id or hostname', () => {
    const text = JSON.stringify(errorReport(markedError(), facts, place)).toLowerCase();

    // As whole words: the hostname may be as short as `vm`.
    const found = Object.entries(markers).filter(([, value]) =>
      new RegExp(
        `(?<!\\w)${value.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\w)`,
      ).test(text),
    );
    expect(found).toEqual([]);
  });

  it('reports a thrown value that is not an error by its kind only', () => {
    const report = errorReport(`${markers.email} failed`, facts, place);

    expect(report.exception.values).toEqual([
      { type: 'string', value: 'A string was thrown', stacktrace: { frames: [] } },
    ]);
  });
});
