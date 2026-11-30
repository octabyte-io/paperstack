// The release workflow's steps, as the tests that check their order and content read them
// (.github/workflows/release.yml).
import { readFileSync } from 'node:fs';

/** The workflow's text, each step's text under its name, and the step names in the order they run. */
export function releaseSteps(): {
  readonly workflow: string;
  readonly steps: ReadonlyMap<string, string>;
  readonly order: readonly string[];
  /** Where the step `name` runs in `order`; throws when there is no such step. */
  readonly at: (name: string) => number;
} {
  const workflow = readFileSync(
    new URL('../.github/workflows/release.yml', import.meta.url),
    'utf8',
  );
  const steps = new Map(
    workflow.split(/\n(?= {6}- )/).flatMap((step) => {
      const name = /^ {6}- name: (.+)$/m.exec(step)?.[1];
      return name === undefined ? [] : [[name, step] as const];
    }),
  );
  const order = [...steps.keys()];
  const at = (name: string) => {
    const index = order.indexOf(name);
    if (index === -1) throw new Error(`release.yml has no step named "${name}"`);
    return index;
  };
  return { workflow, steps, order, at };
}
