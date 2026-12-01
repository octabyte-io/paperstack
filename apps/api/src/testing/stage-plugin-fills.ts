import type { Stage } from './stage-fills.js';
import type { WalkPlugin } from './starting-points.js';

// What the fills of the plugin stages (v0.9 on) made (ADR 0132): what any stage's fill made, as in
// `stage-fills.ts`, and the plugins they installed, as `/api/v1` shows them today, with what only
// SQL sees (a secret still unlocking, the plugin's own data rows). Frozen with the fills.

/** An installed plugin as a stage's fill left it. */
export interface PluginHad {
  plugin: WalkPlugin;
  /** The version taken in. */
  version: string;
  enabled: boolean;
  /** Its saved plain settings by key (any other shows its default). */
  settings: Record<string, unknown>;
  /** Its secret's value, saved as the `walkKey` setting the walk's copy adds (see `walkSecret`). */
  secret: string;
}

/** Rows of a plugin's own table, each column as text, ordered by their first column. */
type Rows = Record<string, string | null>[];

/** What one plugin stage's fill made or changed. */
export interface PluginStage extends Stage {
  /** Installed plugins as they stand after the fill, replacing what earlier stages said of each. */
  plugins?: PluginHad[];
  /** Rows the fill added to each plugin's own tables, by plugin and table. */
  pluginData?: Partial<Record<WalkPlugin, Record<string, Rows>>>;
  /** The plugin texts of the current version of documents, by title. */
  pluginTexts?: Record<string, { plugin: WalkPlugin; text: string }[]>;
}

const ann = 'Ann Lee';
const al = 'Al Ortiz';
const mo = 'Mo Diaz';
const autoTag = 'Auto-tag by file type';
const autoTagScopes = ['documents:write', 'tags:write'];

/** Auto-tag as each stage left it, but for whether it is on and its PDF tag. */
const autoTagHad = (enabled: boolean, pdfTag: string): PluginHad => ({
  plugin: 'autoTag',
  version: '1.0.0',
  enabled,
  settings: { pdfTag },
  secret: 'auto-tag walks the stages',
});

/** A plugin entry of the audit log, done by `doer` on plugin `name`. */
const pluginEntry = (
  activity: string,
  doer: string,
  name: string,
  details: Record<string, unknown>,
) => ({ activity, doer, subject: { kind: 'plugin', name }, details });

/** What each plugin stage's fill made, by the line's name. Frozen with its fill. */
export const pluginStages: Record<string, PluginStage> = {
  'v0.9': {
    plugins: [autoTagHad(true, 'Scan')],
    tags: [{ name: 'Text', color: 'gray' }],
    documents: [
      {
        title: 'Parking permit',
        fileName: 'parking-permit.txt',
        description: '',
        mimeType: 'text/plain',
        createdBy: mo,
        folder: null,
        tags: ['Text'],
        values: {},
        versions: [{ sha256: '842fe7cee8dca8de7e5f235d1a5095bda8e13520cfb7a35e270c1bf48e4bbc4a' }],
      },
    ],
    pluginData: {
      autoTag: {
        tagged_documents: [
          {
            id: 'b5000000-0000-7000-8000-000000000091',
            document_id: 'a3000000-0000-7000-8000-000000000091',
            tag_name: 'Text',
            reason: 'File type is Text',
            version_number: '1',
          },
        ],
      },
    },
    audit: [
      pluginEntry('plugin.installed', ann, autoTag, { version: '1.0.0', keptData: false }),
      pluginEntry('plugin.settings_changed', ann, autoTag, {
        pdfTag: { label: 'PDF tag', from: null, to: 'Scan' },
        walkKey: { label: 'Walk key', change: 'set' },
      }),
      pluginEntry('plugin.enabled', ann, autoTag, {
        version: '1.0.0',
        approvedScopes: autoTagScopes,
      }),
      {
        activity: 'document.uploaded',
        doer: mo,
        subject: { kind: 'document', name: 'Parking permit' },
        details: { folder: null },
      },
      {
        activity: 'document.tag_added',
        doer: autoTag,
        doerPlugin: 'walk-auto-tag',
        subject: { kind: 'document', name: 'Parking permit' },
        details: { tag: 'Text' },
      },
    ],
  },
  'v0.10': {
    plugins: [autoTagHad(false, 'Scans')],
    audit: [
      pluginEntry('plugin.settings_changed', ann, autoTag, {
        pdfTag: { label: 'PDF tag', from: 'Scan', to: 'Scans' },
      }),
      pluginEntry('plugin.disabled', al, autoTag, { version: '1.0.0', cleanUpFailed: false }),
    ],
  },
  'v0.11': {
    plugins: [
      autoTagHad(true, 'Scans'),
      {
        plugin: 'ocr',
        version: '0.2.0',
        enabled: true,
        settings: { languages: ['eng', 'deu'] },
        secret: 'ocr walks the stages',
      },
    ],
    pluginData: {
      ocr: {
        ocr_statuses: [
          {
            version_id: 'a4000000-0000-7000-8000-000000000031',
            status: 'done',
            languages: '{eng,deu}',
            missing_languages: '{}',
          },
        ],
        page_texts: [
          {
            document_id: 'a3000000-0000-7000-8000-000000000031',
            page: '1',
            text: 'Chairs from Bergen Office Supply',
          },
        ],
      },
    },
    pluginTexts: { 'Chair photo': [{ plugin: 'ocr', text: 'Chairs from Bergen Office Supply' }] },
    // Words only in OCR's text, found with no worker running.
    searches: [{ q: 'bergen', finds: ['Chair photo'] }],
    audit: [
      pluginEntry('plugin.installed', ann, 'OCR', { version: '0.2.0', keptData: false }),
      pluginEntry('plugin.settings_changed', ann, 'OCR', {
        languages: { label: 'Languages', from: null, to: ['eng', 'deu'] },
        walkKey: { label: 'Walk key', change: 'set' },
      }),
      pluginEntry('plugin.enabled', ann, 'OCR', {
        version: '0.2.0',
        approvedScopes: ['documents:write'],
      }),
      pluginEntry('plugin.enabled', ann, autoTag, {
        version: '1.0.0',
        approvedScopes: autoTagScopes,
      }),
    ],
  },
  'v0.12': {
    plugins: [
      {
        plugin: 'ai',
        version: '0.12.0',
        enabled: true,
        settings: { provider: 'other', address: 'http://ollama:11434/v1', model: 'llama3.2' },
        secret: 'ai walks the stages',
      },
    ],
    pluginData: {
      ai: {
        ai_runs: [
          {
            document_id: 'a3000000-0000-7000-8000-000000000091',
            version_number: '1',
            state: 'done',
            model: 'llama3.2',
          },
        ],
        ai_suggestions: [
          {
            id: 'b5000000-0000-7000-8000-000000001201',
            document_id: 'a3000000-0000-7000-8000-000000000091',
            kind: 'title',
            value: 'Parking permit for the office car park',
            state: 'suggested',
          },
        ],
      },
    },
    audit: [
      pluginEntry('plugin.installed', ann, 'AI', { version: '0.12.0', keptData: false }),
      pluginEntry('plugin.settings_changed', ann, 'AI', {
        provider: { label: 'Provider', from: null, to: 'other' },
        address: { label: 'Server address', from: null, to: 'http://ollama:11434/v1' },
        model: { label: 'Model', from: null, to: 'llama3.2' },
        walkKey: { label: 'Walk key', change: 'set' },
      }),
      pluginEntry('plugin.enabled', ann, 'AI', {
        version: '0.12.0',
        approvedScopes: ['documents:write', 'tags:write'],
      }),
    ],
  },
  // 1.0.0 added no table or column: its fill only records that it started, so nothing new survives.
  'v1.0.0': {},
  // 1.0.1 added no table or column: its fill only records that it started, so nothing new survives.
  'v1.0.1': {},
};
