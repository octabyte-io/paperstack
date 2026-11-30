import { inspect } from 'node:util';
import { issuesPage } from '../issues-page.js';

// What the api says when its start fails on the database, before it serves anything: each
// outcome in plain words with what to do next (ADR 0139). All of them exit 1, so Compose's restart
// tries again, which is always safe.

const reportThis = `report this, with these lines, on PaperStack's GitHub Issues (${issuesPage})`;

/** A start that failed on the database; its message is what the admin reads, line by line. */
export class DatabaseStartFailedError extends Error {
  constructor(lines: string[], options?: ErrorOptions) {
    super(lines.join('\n'), options);
    this.name = new.target.name;
  }
}

/** The core upgrade failed and was rolled back, so the database is as the previous version left it. */
export class CoreUpgradeFailedError extends DatabaseStartFailedError {
  constructor(
    failure: {
      /** The running PaperStack version. */
      own: string;
      /** The newest PaperStack version that started on the database, if any did. */
      previous: string | undefined;
      /** The migration that failed, or the part of the upgrade around them. */
      step: string;
      /** What Postgres answered. */
      said: string;
      /** The failing SQL statement, or the whole error when there is none. */
      details: string;
    },
    options?: ErrorOptions,
  ) {
    const leftBy =
      failure.previous === undefined
        ? 'your previous PaperStack'
        : `PaperStack ${failure.previous}`;
    super(
      [
        `PaperStack ${failure.own} could not upgrade the database. Nothing was changed: it is still as ${leftBy} left it.`,
        `Step that failed: ${failure.step}. The database said: ${withoutFullStop(failure.said)}.`,
        `What to do: start your previous PaperStack images again (docker compose up -d with the old version), then ${reportThis}.`,
        `Details: ${failure.details}`,
      ],
      options,
    );
  }
}

/** The database didn't answer, however often the api tried; nothing about an upgrade happened. */
export class DatabaseUnreachableError extends DatabaseStartFailedError {
  constructor(address: string, tries: number, cause: unknown) {
    super(
      [
        `PaperStack can't reach its database (${address}) after ${String(tries)} tries: ${reasonOf(cause)}. Check that the postgres container is running: docker compose ps`,
      ],
      { cause },
    );
  }
}

/** The connection dropped before the core upgrade was committed, so nothing was changed. */
export class ConnectionLostError extends DatabaseStartFailedError {
  constructor(own: string, cause: unknown) {
    super(
      [
        `PaperStack ${own} lost its connection to the database during the upgrade. Nothing was changed. Start PaperStack again once the database is back (docker compose up -d).`,
      ],
      { cause },
    );
  }
}

/**
 * The core upgrade was committed, but a step after it failed: the database is already upgraded,
 * so only starting this version again finishes it. `again` when the start before failed the same
 * way.
 */
export class UpgradeUnfinishedError extends DatabaseStartFailedError {
  constructor(failure: { own: string; step: string; again: boolean }, cause: unknown) {
    super(
      [
        `PaperStack ${failure.own} upgraded the database, but could not finish one last step (${failure.step}): ${withoutFullStop(reasonOf(cause))}.`,
        `Start PaperStack ${failure.own} again to finish it. Don't go back to older images: the database is already upgraded.`,
        ...(failure.again
          ? [`It failed the same way at the start before, so please ${reportThis}.`]
          : []),
      ],
      { cause },
    );
  }
}

/**
 * The innermost reason in an error's chain of causes, on one line: Postgres's own message under a
 * failed query, or each address's reason when a connection to several failed.
 */
export function reasonOf(error: unknown): string {
  let innermost = error;
  while (innermost instanceof Error && innermost.cause !== undefined) innermost = innermost.cause;
  if (innermost instanceof AggregateError && innermost.message === '') {
    return [...new Set(innermost.errors.map(reasonOf))].join('; ');
  }
  const message = innermost instanceof Error ? innermost.message : inspect(innermost);
  return oneLine(message);
}

/** Text on one line, its runs of white space made one space. */
export const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

const withoutFullStop = (text: string): string => text.replace(/\.$/, '');
