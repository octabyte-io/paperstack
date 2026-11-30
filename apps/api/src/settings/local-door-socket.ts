import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Where the api's local-only door is (ADR 0087): the socket file `paperstack` opens to reach the
 * running api. The api image fixes it (`LOCAL_DOOR_SOCKET`) in a folder only the app's user can
 * open; tests point the api and the command at a folder of their own. Not a documented setting:
 * outside the image it falls back to a file in the system's temp folder, so `pnpm dev` has one.
 * The api and the command read it alike, from here.
 */
export function localDoorSocketOf(env: NodeJS.ProcessEnv): string {
  const set = env.LOCAL_DOOR_SOCKET?.trim();
  return set === undefined || set === '' ? join(tmpdir(), 'paperstack', 'api.sock') : set;
}
