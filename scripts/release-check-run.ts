// What the release checks that install packages with npm in a temporary folder share: a line printed
// under the check's name, the run's temporary folder and its removal, and the plain environment npm
// runs in.
import { rmSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** One run of the release check `name` (such as `scaffold-check`). */
export class ReleaseCheckRun {
  /** The run's temporary folder: '' until `makeFolder()`, and again once removed. */
  folder = '';

  readonly name: string;

  constructor(name: string) {
    this.name = name;
  }

  /** Prints `line` under the check's name. */
  readonly say = (line: string): void => {
    console.log(`${this.name}: ${line}`);
  };

  /** Makes the run's temporary folder and answers it. */
  async makeFolder(): Promise<string> {
    this.folder = await mkdtemp(join(tmpdir(), `paperstack-${this.name}-`));
    return this.folder;
  }

  /** Removes the temporary folder. Synchronous, so it also runs on Ctrl+C. */
  removeFolder(): void {
    if (this.folder === '') return;
    rmSync(this.folder, { recursive: true, force: true });
    this.folder = '';
  }
}

/**
 * The environment npm (and what it runs) gets: this one without anything pnpm or a test runner
 * passed down (`npm_*` and `pnpm_*` settings, Vitest's and Jest's, NODE_OPTIONS, FORCE_COLOR), with
 * npm's audit, fund and update notices off, plus `settings`.
 */
export function plainNpmEnv(settings: Readonly<Record<string, string>> = {}): NodeJS.ProcessEnv {
  const dropped = /^(npm_|pnpm_|vitest|jest_)|^(node_options|force_color)$/iu;
  const kept = Object.entries(process.env).filter(([key]) => !dropped.test(key));
  return {
    ...Object.fromEntries(kept),
    npm_config_audit: 'false',
    npm_config_fund: 'false',
    npm_config_update_notifier: 'false',
    ...settings,
  };
}
