import { readFileSync } from 'node:fs';
import { errorCodeTable } from '../api-pattern/error-codes.js';

/**
 * The guide's sections, in the order the API docs show them: one Markdown file each in `guide/`
 * (copied next to the build by nest-cli.json's assets), each starting with its own heading so the
 * docs page lists it as its own entry. Events come last, next to the Events tag after the areas.
 */
const sections = [
  'getting-started.md',
  'signing-calls.md',
  'errors.md',
  'paging.md',
  'rate-limits.md',
  'files.md',
  'changes.md',
  'events.md',
] as const;

/** Where the Errors section's code table goes. */
const errorCodesPlace = '<!-- error-codes -->';

/** A Markdown table of every error code with its status and meaning, in the list's order. */
function errorCodeMarkdown(): string {
  const rows = errorCodeTable().map(
    ({ code, status, meaning }) =>
      `| \`${code}\` | ${String(status)} | ${meaning.replaceAll('|', '\\|')} |`,
  );
  return ['| Code | Status | Meaning |', '| --- | --- | --- |', ...rows].join('\n');
}

/**
 * The guide a developer reads before the endpoints, for the documents' `info.description`: the
 * sections joined in their order, with the Errors section's table made from the error code list.
 */
export function apiGuide(): string {
  return sections
    .map((name) => readFileSync(new URL(`guide/${name}`, import.meta.url), 'utf8').trim())
    .join('\n\n')
    .replace(errorCodesPlace, errorCodeMarkdown());
}
