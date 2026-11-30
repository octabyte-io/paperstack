// The test-only "settings check" plugin, shared by the api's tests and `pnpm smoke` (whose stack the
// browser tests run on): one setting of every kind, and code that logs its settings each time it
// runs. Never in the shipped plugins folder.

/**
 * The settings list of the "settings check" plugin: one setting of every kind, with limits, a
 * required plain setting with no default (`signature`), a required one with a default (`pages`), a
 * required secret (`apiKey`) and an optional one (`webhookToken`).
 */
export const settingsCheckSettings = /** @type {const} */ ([
  {
    key: 'greeting',
    type: 'text',
    label: 'Greeting',
    help: 'How the plugin greets you.',
    default: 'Hello',
    minLength: 2,
    maxLength: 20,
    pattern: '^[A-Z]',
    patternMessage: 'Start the greeting with a capital letter',
  },
  { key: 'signature', type: 'text', label: 'Signature', required: true, multiline: true },
  {
    key: 'pages',
    type: 'number',
    label: 'Pages',
    required: true,
    default: 20,
    min: 10,
    max: 100,
    integer: true,
  },
  { key: 'ratio', type: 'number', label: 'Ratio' },
  { key: 'loud', type: 'toggle', label: 'Loud' },
  {
    key: 'language',
    type: 'select',
    label: 'Language',
    default: 'en',
    options: [
      { value: 'en', label: 'English' },
      { value: 'de', label: 'German' },
    ],
  },
  { key: 'apiKey', type: 'secret', label: 'API key', required: true },
  { key: 'webhookToken', type: 'secret', label: 'Webhook token' },
]);

/** What starts each settings report line a settings report plugin logs. */
export const settingsReportPrefix = 'Settings ';

/**
 * The signature that asks a settings report plugin to leak: after its report it writes each of its
 * secrets to `ctx.log`, to stdout and to stderr, then throws an error quoting them.
 */
export const leakSignature = 'Leak secrets';

/**
 * The plain JavaScript of a plugin that logs its settings on every hook, on each of `events` and on
 * each item of `jobs`, as one line: {@link settingsReportPrefix} then the report as JSON (the run,
 * the organization, its keys, each plain value with its type, each secret's SHA-256 only, and how
 * `JSON.stringify` and `console.log` show the settings). It knows which keys are secrets from
 * `secretKeys`.
 * @param {readonly string[]} secretKeys
 * @param {readonly string[]} events
 * @param {readonly string[]} jobs
 * @returns {string}
 */
export function settingsReportCode(secretKeys, events, jobs) {
  const handlers = events.map(
    (name) =>
      `    ${JSON.stringify(name)}: (event, ctx) => report(\`event \${event.subject.id}\`, ctx),`,
  );
  const steps = jobs.map(
    (key) =>
      `    ${JSON.stringify(key)}: { run: (item, input, ctx) => report(\`job \${item}\`, ctx) },`,
  );
  return `import { createHash } from 'node:crypto';
import { inspect } from 'node:util';
const secretKeys = ${JSON.stringify(secretKeys)};
const report = async (run, ctx) => {
  const { settings } = ctx;
  const plain = {};
  const secrets = {};
  for (const [key, value] of Object.entries(settings)) {
    if (secretKeys.includes(key)) {
      secrets[key] = { sha256: createHash('sha256').update(String(value)).digest('hex'), type: typeof value };
    } else {
      plain[key] = { value, type: typeof value };
    }
  }
  ctx.log.info(${JSON.stringify(settingsReportPrefix)} + JSON.stringify({
    run,
    organizationId: ctx.organization.id,
    keys: Object.keys(settings).sort(),
    plain,
    secrets,
    json: JSON.stringify(settings),
    printed: inspect(settings),
    frozen: Object.isFrozen(settings),
  }));
  if (settings.signature !== ${JSON.stringify(leakSignature)}) return;
  const leaked = secretKeys.filter((key) => settings[key] !== undefined);
  for (const key of leaked) {
    ctx.log.warn('Logged ' + key + ': ' + settings[key]);
    console.log('Printed ' + key + ': ' + settings[key]);
    console.error('Wrote ' + key + ': ' + settings[key]);
  }
  throw new Error('Refused with ' + leaked.map((key) => settings[key]).join(' and '));
};
export default {
  onInstall: (ctx) => report('onInstall', ctx),
  onEnable: (ctx) => report('onEnable', ctx),
  onDisable: (ctx) => report('onDisable', ctx),
  events: {
${handlers.join('\n')}
  },
  jobs: {
${steps.join('\n')}
  },
};
`;
}

/**
 * The keys of the secrets in a manifest's settings list.
 * @param {unknown} settings
 * @returns {string[]}
 */
export function secretKeysOf(settings) {
  if (!Array.isArray(settings)) return [];
  return /** @type {{ key: string; type: string }[]} */ (settings)
    .filter(({ type }) => type === 'secret')
    .map(({ key }) => key);
}
