import type { OpenAPIObject } from '@nestjs/swagger';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { EventCatalogue } from '../events/event-catalogue.js';
import { eventCatalogueFile } from '../events/event-catalogue-file.js';
import { eventShape } from '../events/event-shape-parts.js';
import { eventCatalogue } from '../events/event-shapes.js';
import { declareEventWebhooks } from './event-webhooks.js';
import { createOpenApiDocuments } from './openapi-document.js';

// The events in the API docs: every event name and version is a `webhooks` entry under one
// "Events" tag (shown after the 13 areas, see the endpoint names test), laid out like an endpoint.

interface Webhook {
  post: {
    summary: string;
    description: string;
    tags: string[];
    deprecated?: boolean;
    'x-experimental'?: boolean;
    'x-badges'?: { name: string }[];
    requestBody: {
      content: { 'application/json': { schema: object; example: Record<string, unknown> } };
    };
  };
}

let documents: { fullDocument: OpenAPIObject; publicDocument: OpenAPIObject };
beforeAll(async () => {
  documents = await createOpenApiDocuments();
});

const webhooksOf = (document: OpenAPIObject) =>
  (document as { webhooks?: Record<string, Webhook> }).webhooks ?? {};

/** Whether `event` passes `schema`, with the document's components, as a reader's validator says. */
function documentSchemaAccepts(document: OpenAPIObject, schema: object, event: unknown): boolean {
  const ajv = new Ajv2020({ strict: false });
  addFormats.default(ajv);
  ajv.addSchema({ $id: 'document', components: document.components });
  const pointed = JSON.parse(
    JSON.stringify(schema).replaceAll('"#/components/', '"document#/components/'),
  ) as object;
  return ajv.validate(pointed, event);
}

describe('the events in the OpenAPI documents', () => {
  it('lists every event name and version with a shape as a webhook under the Events tag', () => {
    for (const document of [documents.fullDocument, documents.publicDocument]) {
      const webhooks = webhooksOf(document);
      const listed = Object.values(webhooks).map(({ post }) => {
        const { example } = post.requestBody.content['application/json'];
        return `${String(example.name)} ${String(example.version)}`;
      });

      expect(listed).toEqual(
        eventCatalogue.all().map(({ name, version }) => `${name} ${String(version)}`),
      );
      for (const { post } of Object.values(webhooks)) {
        expect(post.tags).toEqual(['Events']);
        expect(post.summary).not.toBe('');
        expect(post.description).toMatch(/Sent when an audit entry records /);
      }
    }
  });

  it('names each webhook after its event and version, with its meaning in the summary', () => {
    const created = webhooksOf(documents.publicDocument)['document.created v1']?.post;

    expect(created?.summary).toBe('document.created, version 1');
    expect(created?.description).toContain(
      'A document was added, with its first version, in a folder or at the top.',
    );
    expect(created?.description).toContain('Sent when an audit entry records document uploaded.');
    expect(created?.deprecated).toBeUndefined();
  });

  it('gives each webhook an example that passes its own shape, with the envelope by reference', () => {
    const document = documents.publicDocument;
    for (const { post } of Object.values(webhooksOf(document))) {
      const { schema, example } = post.requestBody.content['application/json'];

      expect(JSON.stringify(schema)).toContain('"$ref":"#/components/schemas/EventEnvelope"');
      expect(documentSchemaAccepts(document, schema, example)).toBe(true);
      expect(documentSchemaAccepts(document, schema, { ...example, version: 99 })).toBe(false);
      expect(documentSchemaAccepts(document, schema, { ...example, id: undefined })).toBe(false);
    }
  });

  it('marks a version no longer sent, and only those', () => {
    for (const { post } of Object.values(webhooksOf(documents.publicDocument))) {
      const { example } = post.requestBody.content['application/json'];
      const latest = eventCatalogue.latest(String(example.name))?.version;
      const noLongerSent = post.deprecated === true;

      expect(post.summary.endsWith(' (no longer sent)')).toBe(noLongerSent);
      expect(post.description.includes('No longer sent')).toBe(noLongerSent);
      if (example.version !== latest) expect(noLongerSent).toBe(true);
    }
  });

  it('shows versions no longer sent, replaced by a newer one, experimental and deprecated', () => {
    const shape = (meaning: string) =>
      eventShape({
        subject: 'document',
        meaning,
        data: z.strictObject({ name: z.string() }),
        example: { name: 'Invoice April' },
      });
    const catalogue = new EventCatalogue({
      'test.renamed': [
        shape('First shape.'),
        {
          ...shape('Old shape.'),
          replacedBy: 3,
          build: (newest: { name: string }) => newest,
          deprecated: { use: 3, since: '1.3' },
        },
        { ...shape('New shape.'), experimental: true },
      ],
    });
    const document = { openapi: '3.1.0', info: { title: 'Test', version: '1' }, paths: {} };
    declareEventWebhooks(
      document,
      eventCatalogueFile(catalogue, { 'document.edited': 'test.renamed' }),
    );
    const webhooks = webhooksOf(document);
    const [first, replaced, newest] = [1, 2, 3].map(
      (v) => webhooks[`test.renamed v${String(v)}`]?.post,
    );

    expect(first?.summary).toBe('test.renamed, version 1 (no longer sent)');
    expect(first?.description).toContain('No longer sent');
    expect(first?.deprecated).toBe(true);
    expect(replaced?.summary).toBe('test.renamed, version 2 (replaced by version 3)');
    expect(replaced?.description).toContain('Replaced by version 3: this version is still sent');
    expect(replaced?.description).toContain('Deprecated since 1.3, use version 3 instead.');
    expect(replaced?.deprecated).toBe(true);
    expect(replaced?.['x-badges']).toBeUndefined();
    expect(newest?.summary).toBe('test.renamed, version 3');
    expect(newest?.deprecated).toBeUndefined();
    expect(newest?.['x-experimental']).toBe(true);
    expect(newest?.['x-badges']).toEqual([{ name: 'Experimental', position: 'before' }]);
    expect(newest?.description).toContain('Experimental: it may change or go away');
  });

  it('explains events once in an Events guide section, after the other sections', () => {
    const guide = documents.publicDocument.info.description ?? '';
    const events = guide.slice(guide.indexOf('# Events'));

    expect(guide.lastIndexOf('\n# ')).toBe(guide.indexOf('\n# Events'));
    for (const field of [
      'id',
      'name',
      'version',
      'happenedAt',
      'organizationId',
      'doer',
      'subject',
      'auditEntryId',
    ]) {
      expect(events).toContain(`\`${field}\``);
    }
    expect(events).toMatch(/at least once/);
    expect(events).toMatch(/no longer sent/);
  });
});
