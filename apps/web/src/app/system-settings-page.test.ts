import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeApi } from '../testing/fake-api';
import { type RunningWeb, startWeb } from '../testing/start-web';

type Role = 'owner' | 'admin' | 'member' | 'viewer';

const memberCan = ['documents.view', 'documents.download', 'documents.upload', 'documents.edit'];
const adminCan = [...memberCan, 'organization.editSettings', 'plugins.manage', 'system.view'];
const canOf: Record<Role, string[]> = {
  owner: adminCan,
  admin: adminCan,
  member: memberCan,
  viewer: ['documents.view', 'documents.download'],
};

const signedInAs = (role: Role) => ({
  user: { id: 'u1', name: 'Jane Müller', email: 'jane@acme.com', emailVerified: true },
  membership: { id: 'm1', organizationId: 'o1', role },
  organization: { id: 'o1', name: 'Acme Inc.', logoUrl: null },
  can: canOf[role],
});

const row = (queue: string, waiting: number, running: number | null, failed: number) => ({
  queue,
  reachable: true,
  waiting,
  running,
  failed,
});
const unreachable = (queue: string) => ({
  queue,
  reachable: false,
  waiting: null,
  running: null,
  failed: null,
});
const empty = [
  row('thumbnails', 0, 0, 0),
  row('file-texts', 0, 0, 0),
  row('event-deliveries', 0, null, 0),
];
const autoTag = {
  name: 'auto-tag',
  displayName: 'Auto-tag',
  waiting: 0,
  running: 0,
  endedWithFailures: 0,
  standing: 'on',
};

/** The text of `html` (tags stripped, spaces folded). */
const textOf = (html: string) =>
  html
    .replace(/<!-- -->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();

/** The first element of `html` matching `pattern`'s group, as text. */
const partOf = (html: string, pattern: RegExp) => textOf(pattern.exec(html)?.[1] ?? '');

describe('Settings → System at /settings/system', () => {
  let api: FakeApi;
  let web: RunningWeb;

  /** Opens `path` as the signed-in person. */
  async function open(path = '/settings/system') {
    const response = await fetch(`${web.url}${path}`, {
      headers: { cookie: api.cookie },
      redirect: 'manual',
    });
    const html = await response.text();
    const mainHtml = /<main[^>]*>(.*?)<\/main>/s.exec(html)?.[1] ?? '';
    return {
      response,
      html,
      mainHtml,
      main: textOf(mainHtml),
      sections: partOf(html, /<ul[^>]*aria-label="Settings sections"[^>]*>(.*?)<\/ul>/s),
      box: partOf(mainHtml, /<section[^>]*aria-label="[^"]*needs? you"[^>]*>(.*?)<\/section>/s),
      errorReports: partOf(mainHtml, /<p[^>]*data-line="error-reports"[^>]*>(.*?)<\/p>/s),
      reportHolds: partOf(mainHtml, /<p[^>]*data-line="report-holds"[^>]*>(.*?)<\/p>/s),
      metrics: partOf(mainHtml, /<p[^>]*data-line="metrics"[^>]*>(.*?)<\/p>/s),
      rows: [...mainHtml.matchAll(/<tr[^>]*>(.*?)<\/tr>/gs)].map(([, cells = '']) => textOf(cells)),
    };
  }

  const metricsOff = { on: false, port: null };
  const reportsOff = { on: false, host: null };
  const answerQueues = (
    queues: object[],
    plugins: object[] = [],
    metrics: object = metricsOff,
    errorReports: object = reportsOff,
  ) => {
    api.answer('/api/v1/system/queues', {
      status: 200,
      body: JSON.stringify({ queues, plugins, errorReports, metrics }),
    });
  };
  const queueRequests = () => api.received.filter(({ url }) => url === '/api/v1/system/queues');

  beforeAll(async () => {
    api = await FakeApi.start();
    api.setupDone(true);
    web = await startWeb({ API_INTERNAL_URL: api.url });
  });

  afterAll(async () => {
    await web.stop();
    await api.stop();
  });

  beforeEach(() => {
    api.beHealthy('9.8.7-fake');
    answerQueues(empty);
  });

  it.each(['owner', 'admin'] as const)(
    'shows the %s System as the last Settings section, headed and current on its page',
    async (role) => {
      api.answerMe(signedInAs(role));

      const { response, html, sections, main } = await open();

      expect(response.status).toBe(200);
      expect(html).toContain('<title>System · PaperStack</title>');
      expect(sections).toBe('Organization Plugins System');
      expect(html).toMatch(
        /<a(?=[^>]*href="\/settings\/system")(?=[^>]*aria-current="page")[^>]*>.*?System/s,
      );
      expect(main).toContain(
        'Settings System How this install is doing right now. Reload to check again. Check again',
      );
      expect(html).toMatch(/<a[^>]*href="\/settings\/system"[^>]*>.*?Check again/s);
      expect(queueRequests().at(-1)?.headers.cookie).toBe(api.cookie);
    },
  );

  it.each(['member', 'viewer'] as const)(
    'shows the %s no System section, and no access at its address without asking the api',
    async (role) => {
      api.answerMe(signedInAs(role));
      const asked = queueRequests().length;

      const { response, sections, main } = await open();

      expect(response.status).toBe(200);
      expect(sections).not.toContain('System');
      expect(main).toContain("You don't have access to this page");
      expect(main).not.toContain('Background work');
      expect(queueRequests()).toHaveLength(asked);
    },
  );

  it('shows zeros everywhere on a fresh install, no plugin rows and no box', async () => {
    api.answerMe(signedInAs('owner'));

    const { rows, box, main } = await open();

    expect(box).toBe('');
    expect(main).toContain('Everything is running');
    expect(rows).toEqual([
      'Queue Waiting Running Failed Open',
      'Thumbnails Makes the small pictures of each page. 0 0 0',
      'Reading file text Reads the words in each file so search can find them. 0 0 0',
      'Event deliveries Tells plugins and PaperStack’s own handlers what happened to documents. 0 – 0',
      'Plugin jobs · counted from each plugin’s runs, retried from its Jobs section',
      'No installed plugin has jobs.',
    ]);
  });

  it('shows the counts and plugin rows with Off and Held off, and no box while nothing failed', async () => {
    api.answerMe(signedInAs('admin'));
    answerQueues(
      [
        row('thumbnails', 4, 1, 0),
        row('file-texts', 12, 2, 0),
        row('event-deliveries', 3, null, 0),
      ],
      [
        { ...autoTag, waiting: 2, running: 1 },
        { ...autoTag, name: 'ocr', displayName: 'OCR', standing: 'off' },
        { ...autoTag, name: 'ai', displayName: 'AI', standing: 'held_off' },
      ],
    );

    const { rows, box, mainHtml } = await open();

    expect(box).toBe('');
    expect(rows.slice(1)).toEqual([
      'Thumbnails Makes the small pictures of each page. 4 1 0',
      'Reading file text Reads the words in each file so search can find them. 12 2 0',
      'Event deliveries Tells plugins and PaperStack’s own handlers what happened to documents. 3 – 0',
      'Plugin jobs · counted from each plugin’s runs, retried from its Jobs section',
      'Auto-tag 2 1 0',
      'OCR Off 0 0 0',
      'AI Held off 0 0 0',
    ]);
    expect(mainHtml).toMatch(/<a[^>]*href="\/settings\/plugins\/auto-tag\?tab=jobs"[^>]*>Auto-tag/);
    expect(mainHtml).toContain('aria-label="Auto-tag jobs"');
    expect(mainHtml).not.toContain('bg-danger/12');
  });

  it('shows failures as red badges and lists each with its action in the box', async () => {
    api.answerMe(signedInAs('owner'));
    answerQueues(
      [row('thumbnails', 0, 0, 1), row('file-texts', 0, 0, 0), row('event-deliveries', 0, null, 3)],
      [{ ...autoTag, endedWithFailures: 2 }],
    );

    const { box, mainHtml } = await open();

    expect(box).toBe(
      '3 things need you 1 failed in Thumbnails See and retry 3 failed in Event deliveries See and retry Auto-tag: 2 job runs ended with failures Open its Jobs',
    );
    expect(mainHtml).toMatch(/bg-danger\/12[^>]*>1</);
    expect(mainHtml).toMatch(
      /<a[^>]*href="\/settings\/plugins\/auto-tag\?tab=jobs"[^>]*>Open its Jobs/,
    );
  });

  it('says job rows can’t reach the queue server while it is down, the box naming the problem', async () => {
    api.answerMe(signedInAs('owner'));
    api.loseQueue();
    answerQueues(
      [unreachable('thumbnails'), unreachable('file-texts'), row('event-deliveries', 1, null, 0)],
      [autoTag],
    );

    const { rows, box, html } = await open();

    expect(box).toBe(
      'One thing needs you The queue server is not answering. New thumbnails and file text wait until it is back. Documents still open and upload. Check that the valkey container is running.',
    );
    expect(html).toMatch(/data-check="Queue server".*?Down/s);
    expect(rows.slice(1, 4)).toEqual([
      'Thumbnails Makes the small pictures of each page. Can’t reach the queue server',
      'Reading file text Reads the words in each file so search can find them. Can’t reach the queue server',
      'Event deliveries Tells plugins and PaperStack’s own handlers what happened to documents. 1 – 0',
    ]);
    expect(rows.at(-1)).toBe('Auto-tag 0 0 0');
  });

  it('says in the Error reports section, between Status and Background work, that error reports and metrics are off', async () => {
    api.answerMe(signedInAs('owner'));

    const { errorReports, reportHolds, metrics, main } = await open();

    expect(errorReports).toBe(
      'Error reports: Off · set SENTRY_DSN to send them to your own tracker',
    );
    expect(reportHolds).toBe(
      'A report holds the error, where in the code it happened, the request id and the route. It never holds document text, file names, titles, emails, IP addresses, cookies or user ids.',
    );
    expect(metrics).toBe('Metrics: Off · set METRICS_PORT to serve them to your own Prometheus');
    expect(main).toMatch(
      /Status .* Error reports .* Error reports: Off .* A report holds .* Metrics: Off .* Background work/,
    );
  });

  it('says error reports are on, with the tracker’s host they are sent to', async () => {
    api.answerMe(signedInAs('admin'));
    answerQueues(empty, [], metricsOff, { on: true, host: 'glitchtip.example:8000' });

    const { errorReports, reportHolds } = await open();

    expect(errorReports).toBe('Error reports: On, sent to glitchtip.example:8000');
    expect(reportHolds).toMatch(/^A report holds the error/);
  });

  it('says metrics are on, with the port they are served on', async () => {
    api.answerMe(signedInAs('admin'));
    answerQueues(empty, [], { on: true, port: 9464 });

    const { metrics } = await open();

    expect(metrics).toBe('Metrics: On, port 9464');
  });

  it('says the background work could not be loaded when the api fails', async () => {
    api.answerMe(signedInAs('owner'));
    api.answer('/api/v1/system/queues', { status: 500, body: '{}' });

    const { response, main } = await open();

    expect(response.status).toBe(200);
    expect(main).toContain('The background work could not be loaded');
  });
});
