// The in-memory PaperStack's front door: a `fetch` for the real api-client that answers each
// request as the real api does. It finds the public operation, refuses a caller as the api's guard
// does (a person at a plugin-only call, a plugin at a person-only call, then a scope the plugin
// lacks, then a role a person lacks), checks the input against the public file, and answers; an
// operation it can't answer yet fails loudly with `501 not_supported_in_test_environment`, never
// with a made-up answer.
import { scopesGiving } from '../../manifest/scopes.js';
import type { Answer } from './answer.js';
import { auditAnswers } from './audit-answers.js';
import { documentAccessAnswers } from './document-access-answers.js';
import { documentAnswers } from './document-answers.js';
import { documentTagAnswers } from './document-tag-answers.js';
import { documentValueAnswers } from './document-value-answers.js';
import { fieldAnswers } from './field-answers.js';
import { fileAnswers } from './file-answers.js';
import { folderAccessAnswers } from './folder-access-answers.js';
import { folderAnswers } from './folder-answers.js';
import { checkedInput } from './input-check.js';
import { personAnswers } from './person-answers.js';
import { pluginTextAnswers } from './plugin-text-answers.js';
import { type Operation, operations } from './public-file.js';
import { notSupported, Refusal } from './refusal.js';
import { searchAnswers } from './search-answers.js';
import { tagAnswers } from './tag-answers.js';
import { teamAnswers } from './team-answers.js';
import { textAnswers } from './text-answers.js';
import { trashAnswers } from './trash-answers.js';
import { uploadAnswers } from './upload-answers.js';
import { versionAnswers } from './version-answers.js';
import type { Caller, World } from './world.js';

/** Every operation the test environment answers, by its operation id. */
const answers: Readonly<Record<string, Answer>> = {
  ...documentAnswers,
  ...documentTagAnswers,
  ...documentAccessAnswers,
  ...versionAnswers,
  ...fileAnswers,
  ...textAnswers,
  ...pluginTextAnswers,
  ...trashAnswers,
  ...folderAnswers,
  ...folderAccessAnswers,
  ...tagAnswers,
  ...personAnswers,
  ...fieldAnswers,
  ...documentValueAnswers,
  ...searchAnswers,
  ...teamAnswers,
  ...uploadAnswers,
  ...auditAnswers,
};

/** The id of every operation the test environment answers (besides refusing a plugin). */
export const answeredOperations: readonly string[] = Object.keys(answers);

/** The operation `method` and `pathname` reach, with its path values; a fixed path wins a `{value}`. */
function routeOf(
  method: string,
  pathname: string,
): { operation: Operation; path: Record<string, string> } | undefined {
  const sent = pathname.split('/');
  const matches = operations.flatMap((operation) => {
    const parts = operation.path.split('/');
    if (operation.method !== method || parts.length !== sent.length) return [];
    const path: Record<string, string> = {};
    for (const [index, part] of parts.entries()) {
      const value = sent[index] ?? '';
      const name = /^\{(.+)\}$/u.exec(part)?.[1];
      if (name === undefined) {
        if (part !== value) return [];
      } else {
        if (value === '') return [];
        path[name] = decodeURIComponent(value);
      }
    }
    return [{ operation, path, fixed: parts.filter((part) => !part.startsWith('{')).length }];
  });
  return matches.toSorted((a, b) => b.fixed - a.fixed)[0];
}

const notFound = () => new Refusal('not_found', 'Nothing exists at this address.');

/**
 * Refuses what `caller` may not do at `operation`, in the order the api's guard does: any person
 * at a plugin-only call first; a person through a plugin's screen meets the plugin's refusals
 * next, then their own role's.
 */
function checkCallerMay(operation: Operation, caller: Caller): void {
  if (operation.pluginOnly && caller.kind === 'person') {
    throw new Refusal('plugin_only', 'Only a plugin can do this, with its own plugin token.');
  }
  const plugin = caller.kind === 'plugin' ? caller : caller.through;
  if (plugin) {
    if (operation.personOnly) {
      throw new Refusal('not_for_plugins', "A plugin can't do this. It is only for people.");
    }
    const { scope } = operation;
    if (scope && !scopesGiving(scope).some((held) => plugin.scopes.includes(held))) {
      throw new Refusal(
        'insufficient_scope',
        `This access token doesn't have the \`${scope}\` scope.`,
        {},
        {
          'www-authenticate': `Bearer realm="paperstack", error="insufficient_scope", scope="${scope}"`,
        },
      );
    }
  }
  if (caller.kind === 'person' && !operation.roles.includes(caller.role)) {
    throw new Refusal('not_allowed', "Your role doesn't allow this.");
  }
}

/** The JSON body sent, or nothing; `400 bad_request` when it isn't JSON. */
async function jsonOf(request: Request): Promise<unknown> {
  if (!request.headers.get('content-type')?.startsWith('application/json')) return undefined;
  try {
    return (await request.json()) as unknown;
  } catch {
    throw new Refusal('bad_request', 'The request could not be handled.');
  }
}

async function answerTo(
  world: World,
  caller: Caller,
  request: Request,
  answering: Readonly<Record<string, Answer>>,
): Promise<Response> {
  const url = new URL(request.url);
  const route = routeOf(request.method, url.pathname);
  if (!route) throw notFound();
  const { operation, path } = route;
  checkCallerMay(operation, caller);
  const input = checkedInput(operation, url.searchParams, await jsonOf(request));
  const answer = answering[operation.id];
  if (!answer) {
    throw new Refusal(
      notSupported,
      `The test environment doesn't answer ${operation.id} (${operation.method} ${operation.path}) yet. Please report it to PaperStack, naming this call.`,
    );
  }
  const { status, body, file } = await answer({ world, caller, path, ...input, request });
  if (file) {
    return new Response(new Uint8Array(file.bytes), { status, headers: file.headers });
  }
  return body === undefined
    ? new Response(null, { status })
    : Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

/** What `fetchFor` tells about each answered call. */
export interface Answered {
  readonly request: Request;
  readonly status: number;
  /** The refusal's `code`; null for a success. */
  readonly code: string | null;
}

/** The refusal `error` stands for: itself, or for a mistake inside the test environment a 500. */
const refusalOf = (error: unknown) =>
  error instanceof Refusal
    ? error
    : new Refusal(
        'internal_error',
        `The test environment failed: ${error instanceof Error ? error.message : String(error)}`,
      );

/**
 * The `fetch` that sends `caller`'s requests to `world`, telling `onAnswer` of each answer. A
 * mistake inside the test environment answers `500 internal_error`, saying what went wrong.
 * `answering` (every answer, unless a test of the front door itself leaves some out) answers each
 * operation by its id.
 */
export function fetchFor(
  world: World,
  caller: Caller,
  onAnswer: (answered: Answered) => void = () => undefined,
  answering: Readonly<Record<string, Answer>> = answers,
): (request: Request) => Promise<Response> {
  return async (request) => {
    try {
      const response = await answerTo(world, caller, request, answering);
      onAnswer({ request, status: response.status, code: null });
      return response;
    } catch (error) {
      const refusal = refusalOf(error);
      onAnswer({ request, status: refusal.status, code: refusal.code });
      return refusal.answer();
    }
  };
}
