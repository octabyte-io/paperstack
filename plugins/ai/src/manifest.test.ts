// AI's manifest as PaperStack reads it: the scopes it asks for, its plain description, its settings
// in form order with their defaults and help, and its Connection box on the settings page.
import { readFileSync } from 'node:fs';

import { checkManifest } from '@octabyte-io/paperstack-plugin-sdk/manifest';
import { Ajv } from 'ajv';
import { describe, expect, it } from 'vitest';

const readJson = (url: URL): unknown => JSON.parse(readFileSync(url, 'utf8')) as unknown;

const manifestFile = new URL('../manifest.json', import.meta.url);
const manifest = readJson(manifestFile) as { $schema: string; version: string; paperstack: string };

const { version: paperstackVersion } = readJson(
  new URL('../../../package.json', import.meta.url),
) as { version: string };

describe("AI's manifest", () => {
  it("points its $schema at the SDK's local copy of the manifest schema, and passes it", () => {
    expect(manifest.$schema).toBe(
      './node_modules/@octabyte-io/paperstack-plugin-sdk/manifest.schema.json',
    );
    const schema = readJson(new URL(manifest.$schema, manifestFile)) as object;

    expect(new Ajv({ strict: true }).validate(schema, manifest)).toBe(true);
  });

  it('is versioned with PaperStack, as a built-in plugin is', () => {
    expect(manifest.version).toBe(paperstackVersion);
    expect(manifest.paperstack).toBe(paperstackVersion);
  });

  it('asks for documents:write and tags:write, and says plainly that text, OCR’s words and tag names too, may leave the server', () => {
    expect(checkManifest(manifest)).toMatchObject({
      ok: true,
      manifest: {
        name: 'ai',
        displayName: 'AI',
        scopes: ['documents:write', 'tags:write'],
        description:
          "Suggests a title, a description, tags and field values for each new document, and fills them in on its own only where you set it to. To do this it sends the document's file name and text, and the words the OCR plugin reads in scans and photos, to the AI provider you choose, with the names of your organization's tags, fields and field options, so with a cloud provider that text and those names leave this server.",
      },
    });
  });

  it('needs the OCR plugin shipped in the same PaperStack release or later', () => {
    expect(checkManifest(manifest)).toMatchObject({
      ok: true,
      manifest: { requires: { ocr: `>=${paperstackVersion}` } },
    });
  });

  const featureOptions = [
    { value: 'off', label: 'Off' },
    { value: 'suggest', label: 'Suggest' },
    { value: 'fill', label: 'Fill in automatically' },
  ];

  it('has its settings in form order, each with its default and help word for word', () => {
    expect(checkManifest(manifest)).toMatchObject({
      ok: true,
      manifest: {
        settings: [
          {
            key: 'provider',
            type: 'select',
            label: 'Provider',
            required: true,
            default: 'openai',
            options: [
              { value: 'openai', label: 'OpenAI' },
              { value: 'other', label: 'Other OpenAI-compatible server' },
            ],
            help: "Where document text is sent. OpenAI is a cloud service: each document's file name and first 20,000 characters, and the names of your organization's tags, fields and field options, leave this server. Pick Other server to use one you run yourself, such as Ollama, or another service.",
          },
          {
            key: 'address',
            type: 'text',
            label: 'Server address',
            pattern: '^https?://\\S+$',
            patternMessage: 'Enter an address starting with http:// or https://',
            help: 'Only for Other server; OpenAI uses its own address. The address up to /v1, for example http://ollama:11434/v1. For Ollama, raise its context to at least 8,192 (OLLAMA_CONTEXT_LENGTH).',
          },
          {
            key: 'model',
            type: 'text',
            label: 'Model',
            required: true,
            default: 'gpt-6-luna',
            help: "The model's name exactly as your provider writes it. With Azure, use the deployment name.",
          },
          {
            key: 'apiKey',
            type: 'secret',
            label: 'API key',
            help: 'Needed for OpenAI. A server you run yourself often needs none.',
          },
          {
            key: 'autoSuggest',
            type: 'toggle',
            label: 'Use AI on new uploads',
            default: true,
            help: 'Send each new document to the AI as soon as its text is read, then suggest or fill in as set below. When off, nothing is sent until someone clicks Suggest.',
          },
          {
            key: 'title',
            type: 'select',
            label: 'Title',
            required: true,
            default: 'suggest',
            options: featureOptions,
            help: "Off: the AI isn't asked for a title. Suggest: its title waits in the document's AI section until someone accepts it. Fill in automatically: the AI sets the title itself, but only while it is still the file name.",
          },
          {
            key: 'description',
            type: 'select',
            label: 'Description',
            required: true,
            default: 'suggest',
            options: featureOptions,
            help: "Off: the AI isn't asked for a description. Suggest: its description waits in the document's AI section until someone accepts it. Fill in automatically: the AI sets the description itself, but only when it is empty.",
          },
          {
            key: 'tags',
            type: 'select',
            label: 'Tags',
            required: true,
            default: 'suggest',
            options: featureOptions,
            help: "Off: the AI isn't asked for tags. Suggest: its tags wait in the document's AI section until someone accepts them. Fill in automatically: the AI adds matching tags you already have itself. It never removes a tag or creates one.",
          },
          {
            key: 'newTags',
            type: 'toggle',
            label: 'Allow new tags',
            default: true,
            help: "When on, the AI may also propose tags you don't have yet. They are created only when someone accepts them. When off, it picks only from your existing tags.",
          },
          {
            key: 'fields',
            type: 'select',
            label: 'Fields',
            required: true,
            default: 'suggest',
            options: featureOptions,
            help: "Off: the AI isn't asked for field values. Suggest: its field values wait in the document's AI section until someone accepts them. Fill in automatically: the AI fills in empty fields itself. A field with a value is never changed.",
          },
        ],
      },
    });
  });

  it('leaves the address and the key optional, so a missing key never holds it off', () => {
    const { settings } = readJson(manifestFile) as {
      settings: { key: string; required?: boolean }[];
    };

    expect(settings.filter(({ required }) => required === true).map(({ key }) => key)).toEqual([
      'provider',
      'model',
      'title',
      'description',
      'tags',
      'fields',
    ]);
  });

  it('has its Connection box on its settings page, fed and tested by settings read calls', () => {
    expect(checkManifest(manifest)).toMatchObject({
      ok: true,
      manifest: {
        calls: [
          { key: 'suggestions' },
          { key: 'suggest' },
          { key: 'connection', label: 'Connection', kind: 'read', where: 'settings' },
          { key: 'test-connection', label: 'Test connection', kind: 'read', where: 'settings' },
          {},
          {},
          {},
          {},
        ],
        ui: {
          file: 'dist/ui.js',
          settingsSections: [{ key: 'connection', title: 'Connection', call: 'connection' }],
        },
      },
    });
  });

  it('starts on a version’s words being read or handed in by OCR, with its job, and shows the "AI suggestions" section to everyone who may see the document, with "Suggest" (audited as "ran Suggest") for those who may edit it', () => {
    expect(checkManifest(manifest)).toMatchObject({
      ok: true,
      manifest: {
        events: ['version.text_read', 'version.text_saved', 'document.deleted'],
        jobs: [{ key: 'suggest', label: 'Suggest title, description and tags' }, {}],
        calls: [
          {
            key: 'suggestions',
            label: 'AI suggestions',
            kind: 'read',
            where: 'document',
            needs: 'documents.view',
          },
          {
            key: 'suggest',
            label: 'Suggest',
            kind: 'change',
            where: 'document',
            needs: 'documents.edit',
          },
          {},
          {},
          {},
          {},
          {},
          {},
        ],
        ui: {
          sections: [{ key: 'suggestions', title: 'AI suggestions', call: 'suggestions' }],
        },
      },
    });
  });

  it('offers "Suggest with AI" on the selected documents of the list to those who may edit them, after a cost confirm', () => {
    expect(checkManifest(manifest)).toMatchObject({
      ok: true,
      manifest: {
        jobs: [{}, { key: 'suggest-listed', label: 'Suggest with AI' }],
        ui: {
          listActions: [
            {
              key: 'suggest-with-ai',
              label: 'Suggest with AI',
              icon: 'sparkles',
              job: 'suggest-listed',
              confirm:
                'Send the words of the selected documents to your AI provider? Each document is one request, which your provider may charge for.',
              needs: 'documents.edit',
            },
          ],
        },
      },
    });
  });

  it('records an Accept or Reject with a change call only people who may edit the document run', () => {
    expect(checkManifest(manifest)).toMatchObject({
      ok: true,
      manifest: {
        scopes: ['documents:write', 'tags:write'],
        calls: [
          {},
          {},
          {},
          {},
          {
            key: 'decide',
            label: 'Accept or reject AI suggestions',
            kind: 'change',
            where: 'document',
            needs: 'documents.edit',
          },
          {},
          {},
          {},
        ],
      },
    });
  });

  it('records an Undo of an automatic fill with a change call only people who may edit the document run', () => {
    expect(checkManifest(manifest)).toMatchObject({
      ok: true,
      manifest: {
        calls: [
          {},
          {},
          {},
          {},
          {},
          {},
          {},
          {
            key: 'undo',
            label: 'Undo an automatic fill',
            kind: 'change',
            where: 'document',
            needs: 'documents.edit',
          },
        ],
      },
    });
  });

  it('matches a new tag again before an Accept with a read call, as it changes nothing', () => {
    expect(checkManifest(manifest)).toMatchObject({
      ok: true,
      manifest: {
        calls: [
          {},
          {},
          {},
          {},
          {},
          {
            key: 'match-tag',
            label: "Match a new tag to today's tags",
            kind: 'read',
            where: 'document',
            needs: 'documents.view',
          },
          {
            key: 'check-value',
            label: 'Check an edited field value',
            kind: 'read',
            where: 'document',
            needs: 'documents.view',
          },
          {},
        ],
      },
    });
  });
});
