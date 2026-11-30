/** Where a container's start prints and how it exits (tests pass their own). */
export interface RunOptions {
  print?: ((message: unknown) => void) | undefined;
  exit?: ((code: number) => void) | undefined;
}

/** A failure a start knows, whose message is what an admin reads. */
type KnownFailure = abstract new (...args: never[]) => Error;

/**
 * Runs `start` as a container does (the api's and the worker's). When it fails, prints what an
 * admin reads (the plain words of a failure among `known`; anything else in full) and exits 1, so
 * Compose's restart tries again.
 */
export async function runStart<T>(
  start: () => Promise<T>,
  known: readonly KnownFailure[],
  { print = console.error, exit = (code) => process.exit(code) }: RunOptions,
): Promise<T | undefined> {
  try {
    return await start();
  } catch (error) {
    const plain = known.some((failure) => error instanceof failure);
    print(plain ? (error as Error).message : error);
    exit(1);
    return undefined;
  }
}
