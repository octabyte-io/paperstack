// Runs `pnpm breaking-changes` for real (oasdiff in Docker) against a throwaway repo holding small sample
// public API files: one committed at a `v*` tag as the last release, one in the working tree as this release.
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';

import { allowedBreaksFile } from './allowed-breaks.ts';
import {
  eventCataloguePath,
  publicOpenApiFile as realPublicFile,
  publicOpenApiPath as publicPath,
} from './repo.ts';
import { type ThrowawayRepo, throwawayRepo } from './throwaway-repo.ts';
import { versionsPagePath } from './versions-page.ts';

/**
 * A minimal event catalogue file: document.created v1, its data holding the string `fields`, marked deprecated
 * for a version 2 when `deprecated`.
 */
function eventCatalogue(fields: string[], deprecated = false): string {
  const data = {
    type: 'object',
    properties: Object.fromEntries(fields.map((field) => [field, { type: 'string' }])),
    required: fields,
  };
  const event = {
    name: 'document.created',
    version: 1,
    noLongerSent: false,
    ...(deprecated && { deprecated: { use: 2, since: '1.1' } }),
    schema: { type: 'object', properties: { data }, required: ['data'] },
  };
  return `${JSON.stringify({ events: [event] }, null, 2)}\n`;
}

let repo: ThrowawayRepo;
const write = (path: string, text: string) => {
  repo.write(path, text);
};
const breakingChanges = () => repo.breakingChanges();

/** One event as the public API file lists it: `folder.moved` version 1, its data holding `fields`. */
function folderMovedWebhook(fields: string[]): object {
  const data = {
    type: 'object',
    properties: Object.fromEntries(fields.map((field) => [field, { type: 'string' }])),
    required: fields,
  };
  const schema = {
    type: 'object',
    properties: { name: { const: 'folder.moved' }, data },
    required: ['name', 'data'],
  };
  return {
    'folder.moved v1': {
      post: {
        summary: 'folder.moved, version 1',
        requestBody: { content: { 'application/json': { schema } } },
      },
    },
  };
}

/** `GET /api/v1/folders`, answering a list of folder ids, marked `x-experimental` when `experimental`. */
const listFolders = (experimental: boolean) => ({
  '/api/v1/folders': {
    get: {
      operationId: 'listFolders',
      ...(experimental && { 'x-experimental': true }),
      summary: 'List folders',
      responses: {
        '200': {
          description: 'The folders',
          content: {
            'application/json': { schema: { type: 'array', items: { type: 'string' } } },
          },
        },
      },
    },
  },
});

/**
 * A small public API file: `GET /api/v1/documents` answering a document with a `state` (and
 * `GET /api/v1/folders` when `withFolders`, experimental when `experimentalFolders`), and one event whose data holds `eventFields`.
 */
function publicFile(
  options: {
    operationId?: string;
    withTitle?: boolean;
    states?: string[];
    withFolders?: boolean;
    experimentalFolders?: boolean;
    eventFields?: string[];
  } = {},
): string {
  const {
    operationId = 'listDocuments',
    withTitle = true,
    states = ['active', 'trashed'],
    withFolders = false,
    experimentalFolders = false,
    eventFields = ['parentId', 'changes'],
  } = options;
  const properties: Record<string, unknown> = {
    id: { type: 'string' },
    ...(withTitle ? { title: { type: 'string' } } : {}),
    state: { type: 'string', enum: states },
  };
  return `${JSON.stringify(
    {
      openapi: '3.1.0',
      info: { title: 'PaperStack API', version: '1' },
      webhooks: folderMovedWebhook(eventFields),
      paths: {
        ...(withFolders ? listFolders(experimentalFolders) : {}),
        '/api/v1/documents': {
          get: {
            operationId,
            summary: 'List documents',
            responses: {
              '200': {
                description: 'The documents',
                content: {
                  'application/json': {
                    schema: { type: 'object', properties, required: Object.keys(properties) },
                  },
                },
              },
            },
          },
        },
      },
    },
    null,
    2,
  )}\n`;
}

/** The New PaperStack versions page, its "Allowed breaks and deprecations" part holding `lines`. */
function versionsPage(lines: string[]): string {
  const items = lines.map((line) => `- ${line}\n`).join('');
  return `# New PaperStack versions\n\n## Allowed breaks and deprecations\n\n${items}\n## Later\n\nA part that names \`document.created v1\` and \`GET /api/v1/documents\`.\n`;
}

const removedTitle =
  'GET /api/v1/documents removed the required property `title` from the response with the `200` status';

function releaseV010(): void {
  write(publicPath, publicFile());
  repo.release('v0.1.0');
}

beforeEach(() => {
  repo = throwawayRepo();
});

// The first run may pull the pinned oasdiff image.
describe('pnpm breaking-changes', { timeout: 180_000 }, () => {
  it('fails on a removed response field and names the change', () => {
    releaseV010();
    write(publicPath, publicFile({ withTitle: false }));

    const { status, output } = breakingChanges();
    expect(status).toBe(1);
    expect(output).toContain(`comparing ${publicPath} with v0.1.0's`);
    expect(output).toContain(
      '/api/v1: GET /api/v1/documents: removed the required property `title` from the response',
    );
    expect(output).toContain('Undo the breaking /api/v1 changes. A line with a reason');
  });

  it('passes the same removal when the allowed-breaks file lists it with a reason', () => {
    releaseV010();
    write(publicPath, publicFile({ withTitle: false }));
    write(
      allowedBreaksFile,
      `# One line per allowed break.\nEvent document.trashed is no longer sent. Reason: an event line is skipped by oasdiff.\n${removedTitle}. Reason: titles moved to versions.\n`,
    );
    write(
      versionsPagePath,
      versionsPage(['`GET /api/v1/documents` answers no `title`.', '`document.trashed` is gone.']),
    );

    const { status, output } = breakingChanges();
    expect(output).not.toContain('removed the required property');
    expect(status).toBe(0);
  });

  it('refuses that reason line within major 1, but takes a false-alarm line', () => {
    write(publicPath, publicFile());
    repo.release('v1.0.0');
    repo.setVersion('1.1.0');
    write(publicPath, publicFile({ withTitle: false }));

    write(allowedBreaksFile, `${removedTitle}. Reason: titles moved to versions.\n`);
    const refused = breakingChanges();
    expect(refused.status).toBe(1);
    expect(refused.output).toContain(`/api/v1: ${allowedBreaksFile} line 1: "${removedTitle}`);
    expect(refused.output).toContain('/api/v1: GET /api/v1/documents: removed the required');

    write(allowedBreaksFile, `${removedTitle}. Not a break, because no client reads it.\n`);
    const falseAlarm = breakingChanges();
    expect(falseAlarm.output).not.toContain('removed the required property');
    expect(falseAlarm.status).toBe(0);
  });

  it('runs every check when one fails, and fails once at the end', () => {
    write(eventCataloguePath, eventCatalogue(['title']));
    releaseV010();
    write(publicPath, publicFile({ withTitle: false }));
    write(eventCataloguePath, eventCatalogue([]));

    const { status, output } = breakingChanges();
    expect(status).toBe(1);
    expect(output).toContain('/api/v1: GET /api/v1/documents: removed the required property');
    expect(output).toContain(
      'Events: document.created v1: removed or renamed the field `data.title`',
    );
  });

  it('prints each baseline notice and passes when there is no earlier release', () => {
    write(publicPath, publicFile());
    write(eventCataloguePath, eventCatalogue(['title']));

    const { status, output } = breakingChanges();
    expect(status).toBe(0);
    for (const path of [publicPath, eventCataloguePath])
      expect(output).toContain(
        `no earlier v* release to compare ${path} with, so this release becomes the baseline.`,
      );
  });

  it('passes a new response enum value with a warning', () => {
    releaseV010();
    write(publicPath, publicFile({ states: ['active', 'trashed', 'archived'] }));

    const { status, output } = breakingChanges();
    expect(status).toBe(0);
    expect(output).toContain('warning');
    expect(output).toContain('`archived`');
  });

  it('fails on a renamed operation id', () => {
    releaseV010();
    write(publicPath, publicFile({ operationId: 'listAllDocuments' }));

    const { status, output } = breakingChanges();
    expect(status).not.toBe(0);
    expect(output).toContain('`listDocuments`');
  });

  it('compares with the last release, not with a tag on this very commit', () => {
    releaseV010();
    write(publicPath, publicFile({ withTitle: false }));
    repo.release('v0.2.0');

    const { status, output } = breakingChanges();
    expect(status).not.toBe(0);
    expect(output).toContain('v0.1.0');
  });

  it('judges only /api/v1: a field removed from an event passes without a word, a removed endpoint fails', () => {
    write(publicPath, publicFile({ withFolders: true }));
    repo.release('v0.1.0');

    write(publicPath, publicFile({ withFolders: true, eventFields: ['changes'] }));
    const eventChanged = breakingChanges();
    expect(eventChanged.status).toBe(0);
    expect(eventChanged.output).not.toContain('parentId');
    expect(eventChanged.output).not.toContain('warning');

    write(publicPath, publicFile({ eventFields: ['changes'] }));
    const endpointRemoved = breakingChanges();
    expect(endpointRemoved.status).not.toBe(0);
    expect(endpointRemoved.output).toContain('/api/v1/folders');
    expect(endpointRemoved.output).not.toContain('parentId');
  });

  it('leaves an experimental endpoint out on both sides: removing it passes, as does its graduating', () => {
    write(publicPath, publicFile({ withFolders: true, experimentalFolders: true }));
    repo.release('v0.1.0');

    write(publicPath, publicFile());
    const removed = breakingChanges();
    expect(removed.status).toBe(0);
    expect(removed.output).not.toContain('/api/v1/folders');

    write(publicPath, publicFile({ withFolders: true }));
    const graduated = breakingChanges();
    expect(graduated.status).toBe(0);
    expect(graduated.output).not.toContain('/api/v1/folders');
  });

  it('passes on the real public API file, with the data taken out of one of its events', () => {
    const real = JSON.parse(readFileSync(realPublicFile, 'utf8')) as {
      webhooks: Record<string, { post: { requestBody: { content: object } } }>;
    };
    write(publicPath, `${JSON.stringify(real, null, 2)}\n`);
    repo.release('v0.1.0');
    const [someEvent] = Object.values(real.webhooks);
    if (someEvent) someEvent.post.requestBody.content = {};
    write(publicPath, `${JSON.stringify(real, null, 2)}\n`);

    const { status, output } = breakingChanges();
    expect(someEvent).toBeDefined();
    expect(status).toBe(0);
    expect(output).not.toContain('warning');
    expect(output).toContain('no breaking /api/v1 changes since v0.1.0');
  });

  it('skips with a notice when the last release has no public API file', () => {
    repo.release('v0.1.0');
    write(publicPath, publicFile());
    repo.commit('Public API file');

    const { status, output } = breakingChanges();
    expect(status).toBe(0);
    expect(output).toContain(`v0.1.0 has no ${publicPath}`);
  });

  it('fails when an allowed break has no line on New PaperStack versions, and passes with one', () => {
    write(allowedBreaksFile, `# A note.\n${removedTitle}. Reason: titles moved to versions.\n`);
    write(versionsPagePath, versionsPage([]));

    const missing = breakingChanges();
    expect(missing.status).toBe(1);
    expect(missing.output).toContain(
      `New PaperStack versions: ${allowedBreaksFile} line 2: no line under "Allowed breaks and deprecations" on ${versionsPagePath} names \`GET /api/v1/documents\``,
    );

    write(
      versionsPagePath,
      versionsPage(['0.2: `GET /api/v1/documents` answers no `title`; read it from the versions.']),
    );
    expect(breakingChanges().status).toBe(0);
  });

  it('fails when a deprecated part has no line on New PaperStack versions, and passes with one', () => {
    write(eventCataloguePath, eventCatalogue(['title'], true));
    write(versionsPagePath, versionsPage([]));

    const missing = breakingChanges();
    expect(missing.status).toBe(1);
    expect(missing.output).toContain(
      `New PaperStack versions: deprecated event document.created v1: no line under "Allowed breaks and deprecations" on ${versionsPagePath} names \`document.created v1\``,
    );

    write(
      versionsPagePath,
      versionsPage(['1.1: `document.created v1` is deprecated: listen to version 2 instead.']),
    );
    expect(breakingChanges().status).toBe(0);
  });

  it('asks no New PaperStack versions line for a false alarm, as it changes nothing', () => {
    write(allowedBreaksFile, `${removedTitle}. Not a break, because no client reads it.\n`);
    expect(breakingChanges().status).toBe(0);
  });
});
