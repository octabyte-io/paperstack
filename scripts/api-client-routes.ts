// The api-client's route table, written by `pnpm api:types` from the public OpenAPI file: each public
// operation's `METHOD /path` route and its operation id, which the client's types look up, and each
// operation's resource method (`ps.documents.addTag`), which the client builds at run time.
const methods = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];

interface OpenApiDocument {
  paths: Record<string, Record<string, unknown>>;
  /** The API areas, in the docs' order; every operation names one of them as its only tag. */
  tags?: readonly { name: string }[];
  /** The events section, when there is one: not read, since events are no routes. */
  webhooks?: unknown;
}

interface Operation {
  route: string;
  operationId: string;
  area: string;
  /** Whether its success answers a file (a download, a preview, a picture) rather than JSON. */
  answersFile: boolean;
  /** Its deprecation mark (`x-deprecated`), when the operation is deprecated. */
  deprecated?: { use: string; since: string };
}

/**
 * The nouns an operation id names an API area by, longest first, for the areas whose ids don't use
 * the area's own name made singular (`Document` for Documents, `Access` for Access): see `nounsOf`.
 */
const areaNouns: Record<string, readonly string[]> = {
  Versions: ['DocumentVersion'],
  'Audit log': ['AuditEntry'],
};

const prepositions = new Set(['On', 'Of', 'In', 'To', 'For', 'From', 'With', 'By', 'At']);

const wordsOf = (name: string) => name.split(/(?=[A-Z])/).filter((word) => word !== '');

function pluralOf(word: string): string {
  if (word.endsWith('y')) return `${word.slice(0, -1)}ies`;
  return /(s|sh|ch)$/.test(word) ? `${word}es` : `${word}s`;
}

/** Where `noun` (singular or plural) first stands in `words`, and whether it was plural. */
function findNoun(words: string[], noun: string) {
  const singular = wordsOf(noun);
  const plural = [...singular.slice(0, -1), pluralOf(singular.at(-1) ?? '')];
  for (let at = 0; at + singular.length <= words.length; at += 1) {
    const here = words.slice(at, at + singular.length).join('');
    if (here === singular.join('')) return { at, length: singular.length, isPlural: false };
    if (here === plural.join('')) return { at, length: plural.length, isPlural: true };
  }
  return undefined;
}

/** The client's property for an area: `Audit log` is `auditLog`. */
const resourceOf = (area: string) => {
  const name = pascalOf(area);
  return name.charAt(0).toLowerCase() + name.slice(1);
};

/** An area's name as one word in PascalCase: `Audit log` is `AuditLog`. */
const pascalOf = (area: string) =>
  area
    .split(' ')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join('');

/** The nouns of `area`: its own from `areaNouns`, or else its name made singular (`Folders` is `Folder`). */
function nounsOf(area: string): readonly string[] {
  const own = areaNouns[area];
  if (own !== undefined) return own;
  const name = pascalOf(area);
  return [/[^s]s$/.test(name) ? name.slice(0, -1) : name];
}

/**
 * The method name of `operationId` under `area`: the leading verb stays, unless it is the area's
 * own name (`searchDocuments` under Search is `documents`, since `ps.search.searchDocuments` would
 * say it twice); the first of the area's nouns after it is dropped. A preposition left at the end
 * goes too (`changeTagsOnDocuments` is `changeTags`); a plural noun left at the end passes its
 * plural on (`findDuplicateDocuments` is `findDuplicates`).
 */
function methodNameOf(operationId: string, area: string): string {
  const [verb = '', ...rest] = wordsOf(operationId);
  if (verb === resourceOf(area) && rest.length > 0) {
    const [first = '', ...others] = rest;
    return first.charAt(0).toLowerCase() + first.slice(1) + others.join('');
  }
  const nouns = nounsOf(area);
  const found = nouns.map((noun) => findNoun(rest, noun)).find((match) => match !== undefined);
  if (found !== undefined) {
    rest.splice(found.at, found.length);
    const before = rest[found.at - 1];
    if (found.at === rest.length && before !== undefined) {
      if (prepositions.has(before)) rest.pop();
      else if (found.isPlural) rest[found.at - 1] = pluralOf(before);
    }
  }
  return verb + rest.join('');
}

/** Whether a success of `operation` answers content that is not JSON. */
function answersFile(operation: { responses?: unknown }): boolean {
  const answers = (operation.responses ?? {}) as Record<string, { content?: object }>;
  return Object.entries(answers).some(
    ([status, { content = {} }]) =>
      /^2\d\d$/.test(status) &&
      Object.keys(content).length > 0 &&
      !Object.keys(content).some((type) => type.split(';')[0]?.trim() === 'application/json'),
  );
}

function operationsOf(document: OpenApiDocument): Operation[] {
  return Object.entries(document.paths).flatMap(([path, item]) =>
    methods
      .filter((method) => method in item)
      .map((method) => {
        const route = `${method.toUpperCase()} ${path}`;
        const operation = item[method] as {
          operationId?: unknown;
          tags?: unknown;
          responses?: unknown;
          deprecated?: unknown;
          'x-deprecated'?: { use: string; since: string };
        };
        const { operationId, tags } = operation;
        if (typeof operationId !== 'string') throw new Error(`${route} has no operationId`);
        if (!Array.isArray(tags) || tags.length === 0) {
          throw new Error(`${route} (${operationId}) is in no area`);
        }
        if (tags.length > 1) throw new Error(`${route} (${operationId}) is in more than one area`);
        const mark = operation['x-deprecated'];
        return {
          route,
          operationId,
          area: String(tags[0]),
          answersFile: answersFile(operation),
          ...(operation.deprecated === true && mark !== undefined ? { deprecated: mark } : {}),
        };
      }),
  );
}

/**
 * Each area's methods, `{ area: { name: operation } }`; fails on an area the document doesn't list,
 * a clash or an empty name.
 */
function methodsByArea(
  operations: Operation[],
  areas: readonly string[],
): Map<string, Map<string, Operation>> {
  const stale = Object.keys(areaNouns).filter((area) => !areas.includes(area));
  if (stale.length > 0) {
    throw new Error(
      `areaNouns in scripts/api-client-routes.ts names ${stale.join(', ')}, which the public file's tags don't list`,
    );
  }
  const resources = new Map<string, Map<string, Operation>>();
  for (const operation of operations) {
    const { route, operationId, area } = operation;
    if (!areas.includes(area)) {
      throw new Error(
        `${route} (${operationId}) is in the area ${area}, which the public file's tags don't list`,
      );
    }
    const name = methodNameOf(operationId, area);
    if (name === '') throw new Error(`${route} (${area}) makes an empty method name`);
    const resource = resources.get(area) ?? new Map<string, Operation>();
    resources.set(area, resource);
    const taken = resource.get(name);
    if (taken !== undefined) {
      throw new Error(
        `${area}: ${taken.operationId} and ${operationId} both make the method name ${name}; rename one operation id`,
      );
    }
    resource.set(name, operation);
  }
  return resources;
}

/** The text of the route table file for `document` (read for its `paths` and area `tags` only). */
export function apiClientRoutes(document: OpenApiDocument): string {
  const operations = operationsOf(document);
  const areas = (document.tags ?? []).map(({ name }) => name);
  const resources = [...methodsByArea(operations, areas)].flatMap(([area, resource]) => [
    `  ${resourceOf(area)}: {`,
    ...[...resource].flatMap(([name, { route, deprecated }]) => [
      // Editors strike a deprecated method through (`ps.documents.listThings`).
      ...(deprecated
        ? [`    /** @deprecated Use ${deprecated.use} instead (since ${deprecated.since}). */`]
        : []),
      `    ${name}: '${route}',`,
    ]),
    '  },',
  ]);
  return [
    '// Generated by `pnpm api:types` from the public OpenAPI file; do not edit.',
    "// Each public operation's `METHOD /path` route and its operation id.",
    'export const routes = {',
    ...operations.map(({ route, operationId }) => `  '${route}': '${operationId}',`),
    '} as const;',
    '',
    "// Each public operation's resource method, by area: `ps.<area>.<method>` calls its route.",
    'export const resources = {',
    ...resources,
    '} as const;',
    '',
    '// The routes whose success answers a file (a download, a preview, a picture), not JSON.',
    'export const fileAnswers = [',
    ...operations.filter((operation) => operation.answersFile).map(({ route }) => `  '${route}',`),
    '] as const;',
    '',
  ].join('\n');
}
