import type { FieldError } from '../api-pattern/problem.js';
import { publicUrlOf } from '../settings/settings.js';
import type { FinishSetupResult, ServerSetupInput, SetupState } from '../setup/setup.schemas.js';
import { type Command, type CommandCall, defaultPublicUrl, ErrorLineFailure } from './command.js';
import { askDoor, type DoorAnswer, DoorFailure, problemOf } from './door-client.js';
import { setupCall } from './calls.js';

// `paperstack setup` (ADR 0087): first-run setup from the server, with no setup code. It sends the
// setup page's own request through the running api's local-only door, less the code, so the api
// checks the same input rules and records the same `organization.set_up` entry.

type Field = keyof ServerSetupInput;

/**
 * Each value setup takes, in the order it asks for them: its flag (the password has
 * `--password-stdin` instead) and how it is asked for and named.
 */
const fields: { field: Field; flag: string; label: string }[] = [
  { field: 'organizationName', flag: '--organization <name>', label: 'Organization name' },
  { field: 'ownerName', flag: '--name <name>', label: 'Your name' },
  { field: 'email', flag: '--email <email>', label: 'Email' },
  { field: 'password', flag: '--password-stdin', label: 'Password' },
];

const alreadyDone =
  'Setup was already completed on this server. Invite more people from Settings → Team.';

/** The api's refusal `answer`, as setup prints it. */
function refusalOf({ body }: DoorAnswer): DoorFailure {
  const { code, detail } = problemOf(body);
  return new DoorFailure(code, code === 'setup_already_done' ? alreadyDone : detail, body);
}

/** "a", "a and b", "a, b and c". */
const listed = (words: string[]) =>
  words.length < 2
    ? (words[0] ?? '')
    : `${words.slice(0, -1).join(', ')} and ${words.at(-1) ?? ''}`;

/** Finishes first-run setup from the server, asking for whatever its flags leave out. */
export const setup: Command = {
  ...setupCall,
  group: 'Setup',
  synopsis: 'setup',
  summary: 'Create the organization and its Owner, with no setup code',
  help: setupHelp(),
  run: runSetup,
};

function setupHelp(): string[] {
  const flags: [string, string][] = [
    ['--organization <name>', 'The organization’s name'],
    ['--name <name>', 'The Owner’s name'],
    ['--email <email>', 'The Owner’s email, to sign in with'],
    [
      '--password-stdin',
      'Read the Owner’s password from standard input (there is no password flag)',
    ],
    ['--json', 'Print the setup answer as JSON'],
    ['--help, -h', 'Show this help'],
  ];
  const width = Math.max(...flags.map(([flag]) => flag.length)) + 3;
  return [
    'Usage: docker compose exec api paperstack setup [--organization <name>] [--name <name>] [--email <email>] [--password-stdin] [--json]',
    '',
    'Creates the organization and its Owner on a fresh install, with no browser and no setup code. Asks for each value its flags leave out, the password hidden and typed twice.',
    'Same as the setup page.',
    'Needs no --as: there is nobody yet. The new Owner is named as the doer in the audit log.',
    'Refused once setup is done: invite more people from Settings → Team.',
    '',
    'Flags:',
    ...flags.map(([flag, text]) => `  ${flag.padEnd(width)}${text}`),
    '',
    'Examples:',
    '  docker compose exec api paperstack setup',
    '  docker compose exec -T api paperstack setup --organization "Acme Docs" --name "Ann Lee" --email ann@example.com --password-stdin --json < owner-password.txt   # in a script',
  ];
}

async function runSetup(call: CommandCall): Promise<number> {
  const { env, terminal } = call;
  const fromStdin = call.flags.has('password-stdin');
  /** The value given with `flag` ("--email <email>"), if any. */
  const given = (flag: string) => call.values.get(flag.slice(2).split(' ')[0] ?? '') || undefined;
  const missing = fields
    .filter(({ field, flag }) => (field === 'password' ? !fromStdin : given(flag) === undefined))
    .map(({ flag }) => flag);
  if (!terminal.attached && missing.length > 0) {
    throw new ErrorLineFailure(
      'needs_terminal',
      `paperstack setup asks for what is missing, and no terminal is attached to answer. Add ${listed(missing)}.`,
      2,
    );
  }
  const stop = terminal.interrupted;
  const state = await askDoor(env, 'GET', '/setup', { stop });
  if (state.status !== 200) throw refusalOf(state);
  if ((state.body as SetupState).done) throw new DoorFailure('setup_already_done', alreadyDone);

  const input: Partial<ServerSetupInput> = Object.fromEntries(
    fields.flatMap(({ field, flag }) => {
      const value = field === 'password' ? undefined : given(flag);
      return value === undefined ? [] : [[field, value]];
    }),
  );
  if (fromStdin) input.password = (await terminal.readStdin()).replace(/\r?\n$/u, '');
  for (;;) {
    for (const { field, label } of fields) {
      input[field] ??=
        field === 'password' ? await askPassword(call) : await terminal.ask(`${label}: `);
    }
    const answer = await askDoor(env, 'POST', '/setup/from-server', { body: input, stop });
    if (answer.status >= 200 && answer.status < 300) {
      printSetUp(call, answer.body as FinishSetupResult);
      return 0;
    }
    const { code } = problemOf(answer.body);
    if (code !== 'validation_failed') throw refusalOf(answer);
    const { errors = [] } = answer.body as { errors?: FieldError[] };
    const reasons = errors.map(({ field, message }) => {
      const label = fields.find((each) => each.field === field)?.label ?? field;
      return `error: ${label}: ${message}`;
    });
    // In script form there is nobody to ask again.
    if (!terminal.attached) {
      throw new DoorFailure(code, problemOf(answer.body).detail, answer.body, reasons);
    }
    for (const reason of reasons) terminal.err(reason);
    // Each bad value is asked for again.
    const bad = new Set(errors.map(({ field }) => field));
    for (const { field } of fields) if (bad.has(field)) input[field] = undefined;
  }
}

/** Asks for the password twice, hidden, until both match. */
async function askPassword({ terminal }: CommandCall): Promise<string> {
  for (;;) {
    const password = await terminal.askHidden('Password: ');
    if ((await terminal.askHidden('Password again: ')) === password) return password;
    terminal.err('The passwords don’t match. Type them again.');
  }
}

/** Prints what was set up and where to sign in, with a note when `PUBLIC_URL` isn't set. */
function printSetUp({ env, json, terminal }: CommandCall, result: FinishSetupResult): void {
  const { organization, owner } = result;
  const publicUrl = publicUrlOf(env);
  if (json) terminal.out(JSON.stringify(result));
  else {
    terminal.out(
      `PaperStack is set up: ${organization.name} (${organization.slug}), owner ${owner.name} ${owner.email}. Sign in at ${publicUrl ?? defaultPublicUrl}/sign-in`,
    );
  }
  if (publicUrl === undefined) {
    // A note beside the address; under `--json` it goes with the warnings, keeping the JSON alone.
    (json ? terminal.err : terminal.out)(
      `PUBLIC_URL isn't set, so this address assumes ${defaultPublicUrl}. If you open PaperStack on another address, sign in there instead.`,
    );
  }
}
