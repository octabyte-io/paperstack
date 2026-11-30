// A stand-in for Docker in the tests: it records every command `paperstack dev` runs and answers
// each one as `answer` says (by default: worked, printed nothing), at once or once its promise settles.
// A followed command (`logs --follow`) that `answer` leaves unanswered runs on until it is stopped.
import type { Docker, DockerResult, Follow } from './docker.js';

/** Resolves once `stop` fires. */
const stopped = (stop: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (stop.aborted) resolve();
    else {
      stop.addEventListener(
        'abort',
        () => {
          resolve();
        },
        { once: true },
      );
    }
  });

/** A recording Docker: `docker` to hand to the command, `composeCommands()` to read what it ran. */
export function recordingDocker(
  answer?: (
    args: string[],
    input?: string,
    follow?: Follow,
  ) => Partial<DockerResult> | undefined | Promise<Partial<DockerResult> | undefined>,
) {
  const calls: string[][] = [];
  const docker: Docker = async (args, input, follow) => {
    calls.push(args);
    const answered = await answer?.(args, input, follow);
    if (answered === undefined && follow !== undefined) await stopped(follow.stop);
    return { exitCode: 0, stdout: '', stderr: '', ...answered };
  };
  return {
    docker,
    /** Each `docker compose --file <file> …` command run, as the words after the file. */
    composeCommands: (): string[] =>
      calls.map((args) =>
        args[0] === 'compose' && args[1] === '--file'
          ? args.slice(3).join(' ')
          : `docker ${args.join(' ')}`,
      ),
  };
}
