// Error reports on the smoke install for `pnpm smoke` (scripts/smoke.ts), ADR 0127: the install sets
// SENTRY_DSN (envSettings) to the fake Sentry-format receiver in compose.smoke.yaml, so web, the api and
// the worker each report to it. Settings → System says so; each built image says so as it starts; and
// the api and worker images each send one report, built by the image's own report builder from an error
// carrying marker values, which the fake receives holding the allowed fields only and no marker. (Web's
// builder is bundled into its server, so it can't be called from outside; its unit test covers it.)
import { composeOutput, envSettings } from './smoke-compose.ts';
import { expectEqual, get, signIn, step } from './smoke-http.ts';

/** Where the fake receiver lists the reports it got (compose.smoke.yaml publishes it). */
const receivedUrl = `http://127.0.0.1:${process.env['SMOKE_FAKE_SENTRY_PORT'] ?? '8996'}/fake/received`;

/** The tracker host the install reports to, as its SENTRY_DSN names it. */
const trackerHost = new URL(envSettings['SENTRY_DSN'] ?? '').host;

/** What a report may never hold: planted in the error each app reports. */
const markers = {
  email: 'quill.marker@example.org',
  ip: '198.51.100.77',
  fileName: 'Zephyr-ledger-5521.pdf',
  title: 'Tangerine Glacier Lease',
};

/** A report the fake got: the envelope's event, as it parsed it. */
interface Received {
  event?: { tags?: Record<string, string>; exception?: unknown };
}

/**
 * Builds and sends one report from inside a container, with the image's own report builder and
 * sender and its own SENTRY_DSN and NODE_ENV: argument 1 is the app, argument 2 the message.
 */
const reportScript =
  "const r=await import('@paperstack/error-reports');" +
  'const to=r.sentryDsn.parse(process.env.SENTRY_DSN);' +
  "const environment=process.env.NODE_ENV||'production';" +
  'const report=r.errorReport(new Error(process.argv[2]),' +
  '{app:process.argv[1],release:process.argv[3],environment},' +
  "{at:new Date(),root:process.cwd()+'/'});" +
  'const warning=await r.sendErrorReport({...to,environment},report,' +
  '{version:process.argv[3],sentAt:new Date()});' +
  'if(warning!==undefined){console.error(warning);process.exit(1);}';

/** The message each app reports: every marker, in the places a real error carries them. */
const markedMessage =
  `Key (email)=(${markers.email}) from ${markers.ip} reading /var/lib/paperstack/files/${markers.fileName}` +
  ` named "${markers.title}"`;

async function received(): Promise<Received[]> {
  return (await (await fetch(receivedUrl)).json()) as Received[];
}

/** Checks error reports on the running install of PaperStack `version`, signing `owner` in. */
export async function errorReportsReachTheTracker(
  owner: { email: string; password: string },
  version: string,
): Promise<void> {
  await step(`Settings → System reads "Error reports: On, sent to ${trackerHost}"`, async () => {
    const cookie = await signIn(owner.email, owner.password);
    const page = await get('/settings/system', cookie);
    expectEqual(page.status, 200, 'GET /settings/system status');
    const text = page.body.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
    expectEqual(
      text.includes(`Error reports: On, sent to ${trackerHost}`),
      true,
      'the Error reports line',
    );
  });
  await step('web, the api and the worker each say at start-up where reports go', async () => {
    for (const app of ['web', 'api', 'worker']) {
      const log = await composeOutput('logs', '--no-color', app);
      expectEqual(
        log.includes(`Error reports on: sending to ${trackerHost}`),
        true,
        `${app} start-up line`,
      );
    }
  });
  await step('the built api and worker each deliver one report with no marker', async () => {
    const before = (await received()).length;
    for (const app of ['api', 'worker']) {
      await composeOutput(
        'exec',
        '-T',
        app,
        'node',
        '--input-type=module',
        '-e',
        reportScript,
        app,
        markedMessage,
        version,
      );
    }
    const reports = (await received()).slice(before);
    expectEqual(
      reports.map(({ event }) => event?.tags?.['app']).sort(),
      ['api', 'worker'],
      'the apps reporting',
    );
    const sent = JSON.stringify(reports).toLowerCase();
    for (const [name, value] of Object.entries(markers)) {
      expectEqual(sent.includes(value.toLowerCase()), false, `a report holds the ${name}`);
    }
  });
}
