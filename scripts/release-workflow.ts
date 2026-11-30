// The release workflow's jobs and steps, as the tests that check their order and content read them
// (.github/workflows/release.yml). The jobs run side by side unless one `needs` another, so a step runs before
// another when it comes earlier in the same job, or in a job the other's job needs, directly or not.
import { readFileSync } from 'node:fs';

/** One step of a job: its name and its text. */
interface Step {
  readonly job: string;
  readonly index: number;
  readonly name: string;
  readonly text: string;
}

/** The jobs a job's `needs:` names, as a list or a single job. */
function needsOf(jobText: string): string[] {
  const value = /^ {4}needs: (.+)$/m.exec(jobText)?.[1]?.trim();
  if (value === undefined) return [];
  return value.startsWith('[')
    ? value
        .slice(1, -1)
        .split(',')
        .map((job) => job.trim())
    : [value];
}

export function releaseSteps(): {
  readonly workflow: string;
  /** Each step's text under its name (the first, when jobs share a step name). */
  readonly steps: ReadonlyMap<string, string>;
  /** Each job's name and the jobs it needs. */
  readonly needs: ReadonlyMap<string, readonly string[]>;
  /** The job each step named `name` runs in; throws when there is no such step. */
  readonly jobsOf: (name: string) => readonly string[];
  /** The names of the job's steps, in order. */
  readonly stepsOf: (job: string) => readonly string[];
  /** Whether every step named `later` runs after a step named `earlier`; throws when either is missing. */
  readonly before: (earlier: string, later: string) => boolean;
  /** Whether the job `later` needs the job `earlier`, directly or through other jobs. */
  readonly jobNeeds: (later: string, earlier: string) => boolean;
} {
  const workflow = readFileSync(
    new URL('../.github/workflows/release.yml', import.meta.url),
    'utf8',
  );
  const jobsText = workflow.slice(workflow.indexOf('\njobs:\n'));
  const needs = new Map<string, string[]>();
  const all: Step[] = [];
  for (const jobText of jobsText.split(/\n(?= {2}[\w-]+:\n)/).slice(1)) {
    const job = /^ {2}([\w-]+):/.exec(jobText)?.[1] ?? '';
    needs.set(job, needsOf(jobText));
    jobText.split(/\n(?= {6}- )/).forEach((text, index) => {
      const name = /^ {6}- name: (.+)$/m.exec(text)?.[1];
      if (name !== undefined) all.push({ job, index, name, text });
    });
  }
  const jobNeeds = (later: string, earlier: string): boolean =>
    (needs.get(later) ?? []).some((job) => job === earlier || jobNeeds(job, earlier));
  const named = (name: string) => {
    const found = all.filter((step) => step.name === name);
    if (found.length === 0) throw new Error(`release.yml has no step named "${name}"`);
    return found;
  };
  const runsBefore = (a: Step, b: Step) =>
    a.job === b.job ? a.index < b.index : jobNeeds(b.job, a.job);
  return {
    workflow,
    steps: new Map(all.toReversed().map((step) => [step.name, step.text])),
    needs,
    jobsOf: (name) => named(name).map((step) => step.job),
    stepsOf: (job) => all.filter((step) => step.job === job).map((step) => step.name),
    before: (earlier, later) => {
      const earlierSteps = named(earlier);
      return named(later).every((b) => earlierSteps.some((a) => runsBefore(a, b)));
    },
    jobNeeds,
  };
}
