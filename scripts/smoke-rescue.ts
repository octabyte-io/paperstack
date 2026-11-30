// The rescue command step of `pnpm smoke` (scripts/smoke.ts): `paperstack reset-password` in the running api
// container.
import type { ComposeResult } from './smoke-compose.ts';
import { expectEqual, post, step } from './smoke-http.ts';

/** Runs `docker compose` on the smoke project with its output captured, whether or not it fails. */
type Compose = (args: string[]) => Promise<ComposeResult>;

/**
 * `docker compose exec api paperstack reset-password` prints a working reset link for the owner
 * (on http://localhost:3000, as PUBLIC_URL isn't set yet) that never reaches the api's log, and refuses an
 * unknown email with an error.
 */
export async function rescueCommand(compose: Compose, ownerEmail: string): Promise<void> {
  const resetPassword = ['exec', '-T', 'api', 'paperstack', 'reset-password'];
  let token = '';
  await step('docker compose exec api paperstack reset-password prints a reset link', async () => {
    const printed = await compose([...resetPassword, ownerEmail]);
    expectEqual(printed.status, 0, 'exit code');
    const [first, link = '', note = ''] = printed.stdout.split('\n');
    const found = /^http:\/\/localhost:3000\/reset-password#([\w-]{43})$/.exec(link);
    expectEqual(
      { first, link: found !== null, note: note.startsWith("PUBLIC_URL isn't set") },
      { first: `Reset link for ${ownerEmail} (works once, for 1 hour):`, link: true, note: true },
      'printed lines',
    );
    token = found?.[1] ?? '';
  });
  await step("the printed reset link works: looking it up answers the owner's email", async () => {
    const lookup = await post('/api/v1/password-resets/lookup', { token });
    expectEqual(lookup.status, 200, 'POST /api/v1/password-resets/lookup status');
    expectEqual(JSON.parse(lookup.body), { email: ownerEmail }, 'lookup');
  });
  await step('docker compose logs api does not hold the printed reset link', async () => {
    if ((await compose(['logs', '--no-color', 'api'])).stdout.includes(token)) {
      throw new Error('the api log holds the reset link');
    }
  });
  await step('paperstack reset-password refuses an unknown email with an error', async () => {
    const unknown = await compose([...resetPassword, 'nobody@smoke.example']);
    expectEqual(
      { status: unknown.status, stdout: unknown.stdout, stderr: unknown.stderr },
      { status: 1, stdout: '', stderr: 'No user with the email nobody@smoke.example.\n' },
      'exit and output',
    );
  });
}
