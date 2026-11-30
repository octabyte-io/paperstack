import { describe, expect, it } from 'vitest';

import { checkManifest } from './index.js';

const autoTag = {
  name: 'auto-tag',
  version: '1.0.0',
  displayName: 'Auto-tag',
  paperstack: '^0.9.0',
  scopes: ['tags:write'],
  events: [],
};

const jobs = [
  { key: 'tag-existing', label: 'Tag existing documents' },
  { key: 'clean-up', label: 'Clean up old tags' },
];

const commands = [
  {
    key: 'tag-all',
    label: 'Tag existing documents',
    description: 'Tags every document already in the organization by its file type.',
    job: 'tag-existing',
    input: { overwrite: false },
    confirm: 'This tags every document. Carry on?',
  },
  {
    key: 'clean-up',
    label: 'Clean up',
    description: 'Removes tags no document uses.',
    job: 'clean-up',
  },
];

/** The problems `checkManifest` finds in a manifest with these `jobs` and `commands`. */
function problemsOf(fields: { jobs?: unknown; commands?: unknown }): readonly string[] {
  const answer = checkManifest({ ...autoTag, ...fields });
  return answer.ok ? [] : answer.problems;
}

/** `count` jobs, or commands of the first job, each with its own key. */
const manyJobs = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ key: `job-${String(index)}`, label: 'A job' }));
const manyCommands = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    key: `command-${String(index)}`,
    label: 'A command',
    description: 'Starts a job.',
    job: 'job-0',
  }));

describe('the manifest’s jobs and commands', () => {
  it('takes jobs and commands with every part, kept as written', () => {
    expect(checkManifest({ ...autoTag, jobs, commands })).toEqual({
      ok: true,
      warnings: [],
      manifest: { ...autoTag, jobs, commands },
    });
  });

  it('takes jobs without commands, and leaves a plugin with neither as it was', () => {
    expect(problemsOf({ jobs })).toEqual([]);
    expect(checkManifest(autoTag)).toEqual({ ok: true, manifest: autoTag, warnings: [] });
  });

  it('takes up to 20 jobs and up to 10 commands', () => {
    expect(problemsOf({ jobs: manyJobs(20), commands: manyCommands(10) })).toEqual([]);
  });

  it('refuses more than 20 jobs', () => {
    expect(problemsOf({ jobs: manyJobs(21) })).toEqual(['"jobs" may list at most 20 jobs']);
  });

  it('refuses more than 10 commands', () => {
    expect(problemsOf({ jobs: manyJobs(1), commands: manyCommands(11) })).toEqual([
      '"commands" may list at most 10 commands',
    ]);
  });

  it('refuses a job key used twice', () => {
    expect(problemsOf({ jobs: [...jobs, { key: 'clean-up', label: 'Again' }] })).toEqual([
      'Job `clean-up`: "key" is used by an earlier job',
    ]);
  });

  it('refuses a command key used twice', () => {
    expect(
      problemsOf({ jobs, commands: [...commands, { ...commands[1], label: 'Again' }] }),
    ).toEqual(['Command `clean-up`: "key" is used by an earlier command']);
  });

  it('refuses a command naming a job the plugin does not list', () => {
    expect(problemsOf({ jobs, commands: [{ ...commands[1], job: 'retag' }] })).toEqual([
      'Command `clean-up`: "job" names "retag", which is not one of the plugin’s jobs',
    ]);
    expect(problemsOf({ commands: [commands[1]] })).toEqual([
      'Command `clean-up`: "job" names "clean-up", which is not one of the plugin’s jobs',
    ]);
  });

  it('wants lowercase keys', () => {
    expect(
      problemsOf({
        jobs: [{ key: 'TagAll', label: 'Tag all' }],
        commands: [{ ...commands[1], key: 'clean_up', job: 'TagAll' }],
      }),
    ).toEqual([
      'Job `TagAll`: "key" must be 1 to 40 lowercase letters, digits and single dashes, starting with a letter',
      'Command `clean_up`: "key" must be 1 to 40 lowercase letters, digits and single dashes, starting with a letter',
    ]);
  });

  it('names each missing or bad part, by the entry it belongs to', () => {
    expect(
      problemsOf({
        jobs: [{ label: '' }, 'tag'],
        commands: [{ key: 'run', job: 'x', label: 'a'.repeat(41), description: 'a\nb', extra: 1 }],
      }),
    ).toEqual([
      'Job 1: "key" is missing',
      'Job 1: "label" must be 1 to 80 characters',
      'Job 2 must be an object',
      'Command `run`: "label" must be 1 to 40 characters',
      'Command `run`: "description" must be one line of 1 to 200 characters',
      'Command `run`: "extra" is not a property of a command',
      'Command `run`: "job" names "x", which is not one of the plugin’s jobs',
    ]);
  });

  it('wants a confirm text that is not empty and a fixed input of at most 64 KB', () => {
    expect(
      problemsOf({
        jobs,
        commands: [{ ...commands[1], confirm: '', input: { text: 'a'.repeat(64 * 1024) } }],
      }),
    ).toEqual([
      'Command `clean-up`: "input" must be at most 64 KB as JSON',
      'Command `clean-up`: "confirm" must be 1 to 300 characters',
    ]);
  });

  it('refuses lists that are no lists', () => {
    expect(problemsOf({ jobs: { tag: 'Tag' }, commands: 'tag' })).toEqual([
      '"jobs" must be a list of jobs',
      '"commands" must be a list of commands',
    ]);
  });
});
