// Frame pages (ADR 0105, ADR 0108): the one HTML page a plugin that isn't official shows its
// sections in, inside a sandboxed frame. Built once at start-up from the plugin's UI files the
// catalogue already holds, with everything inside it (the frame can load nothing): PaperStack's
// frame starter code, the plugin's UI file, the frame-only Frost stylesheet, the plugin's CSS and
// the Inter font. Its scripts run only by hash, so the policy is worked out here, with the page.
// Building a page only joins bytes: the plugin's code is never parsed or run here.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import type { OfficialPlugins } from './official-plugins.js';
import type { FoundPlugin, PluginCatalogue } from './plugin-catalogue.js';
import type { PluginUIFiles } from './plugin-ui-files.js';

/** The parts PaperStack writes inside every frame page, as `@paperstack/plugin-frame` built them. */
export interface FrameParts {
  /** The frame starter code: the frame's own React, the `/ui` entry and its half of the bridge. */
  readonly starter: string;
  /** The frame-only Frost stylesheet. */
  readonly stylesheet: string;
  /** Inter for Latin letters, as a data font. */
  readonly font: string;
}

/** One plugin's frame page, as built. */
export interface FramePage {
  /** A fingerprint of the whole page: the same UI files and starter code give the same one. */
  readonly fingerprint: string;
  readonly bytes: Buffer;
  /** The page's `Content-Security-Policy`, allowing exactly its two scripts. */
  readonly policy: string;
}

/**
 * The `Permissions-Policy` of every frame page: no camera, microphone, location, clipboard,
 * fullscreen, payment or similar powerful feature, whatever the page or the frame tag asks for.
 */
export const framePermissions = [
  'camera',
  'microphone',
  'geolocation',
  'clipboard-read',
  'clipboard-write',
  'fullscreen',
  'payment',
  'usb',
  'serial',
  'hid',
  'bluetooth',
  'midi',
  'display-capture',
  'screen-wake-lock',
  'publickey-credentials-get',
  'accelerometer',
  'gyroscope',
  'magnetometer',
]
  .map((feature) => `${feature}=()`)
  .join(', ');

/** Reads the frame parts the api ships with, from the frame package's build. */
async function shippedFrameParts(): Promise<FrameParts> {
  const resolve = createRequire(import.meta.url).resolve;
  const part = (name: string) => readFile(resolve(`@paperstack/plugin-frame/${name}`), 'utf8');
  const [starter, stylesheet, font] = await Promise.all(
    ['starter.js', 'frame.css', 'font.css'].map(part),
  );
  return { starter: starter ?? '', stylesheet: stylesheet ?? '', font: font ?? '' };
}

/**
 * `text` made safe inside a `<script>`: each `<` that would end the script or open a comment or
 * another script written `\x3C`, which JavaScript reads the same in a string, template or pattern.
 */
const insideScript = (text: string) => text.replace(/<(?=\/?script|!--)/giu, '\\x3C');

/** `text` made safe inside a `<style>`: `</style` written `<\/style`, the same to CSS. */
const insideStyle = (text: string) => text.replace(/<\/(?=style)/giu, '<\\/');

const sha256 = (text: string, encoding: 'hex' | 'base64') =>
  createHash('sha256').update(text).digest(encoding);

/**
 * The frame page of a plugin with UI files `ui`, with `parts`; `undefined` when it has no UI file.
 * Nothing in it can be widened: the policy is the same for every plugin bar its scripts' hashes.
 */
function framePageOf(parts: FrameParts, ui: PluginUIFiles): FramePage | undefined {
  if (ui.file === undefined) return undefined;
  const starter = insideScript(parts.starter);
  const file = insideScript(ui.file.bytes.toString('utf8'));
  const styles = [parts.stylesheet, ...(ui.css ? [ui.css.bytes.toString('utf8')] : []), parts.font];
  const page = [
    '<!doctype html><html><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<script>${starter}</script><script type="module">${file}</script>`,
    ...styles.map((style) => `<style>${insideStyle(style)}</style>`),
    '</head><body></body></html>',
  ].join('');
  const hashes = [starter, file].map((script) => `'sha256-${sha256(script, 'base64')}'`).join(' ');
  return {
    fingerprint: sha256(page, 'hex'),
    bytes: Buffer.from(page, 'utf8'),
    policy: [
      'sandbox allow-scripts allow-forms',
      "default-src 'none'",
      `script-src ${hashes}`,
      "style-src 'unsafe-inline'",
      'img-src data: blob:',
      'font-src data:',
      "form-action 'none'",
      "base-uri 'none'",
      "frame-ancestors 'self'",
    ].join('; '),
  };
}

/** The address our page frames `page`, the frame page of plugin `name`, at. */
export const frameAddressOf = (name: string, page: FramePage | undefined): string | null =>
  page ? `/api/v1/plugins/${name}/ui/${page.fingerprint}/frame` : null;

/** The frame pages built at start-up, by plugin name: one per plugin that isn't official. */
export class PluginFrames {
  private readonly pages = new Map<string, { ui: PluginUIFiles; page: FramePage }>();

  /** Builds a frame page with `parts` for each of `plugins` that has a UI file. */
  constructor(parts: FrameParts, plugins: readonly FoundPlugin[]) {
    for (const { manifest, ui } of plugins) {
      const page = framePageOf(parts, ui);
      if (page) this.pages.set(manifest.name, { ui, page });
    }
  }

  /** The frame page of `plugin`, as its folder was read, when it has one. */
  of({ manifest, ui }: Pick<FoundPlugin, 'manifest' | 'ui'>): FramePage | undefined {
    const built = this.pages.get(manifest.name);
    return built?.ui === ui ? built.page : undefined;
  }
}

/**
 * The frame pages of the plugins in `catalogue` that aren't official, built at start-up with the
 * frame parts the api ships with.
 */
export async function builtPluginFrames(
  catalogue: PluginCatalogue,
  official: OfficialPlugins,
): Promise<PluginFrames> {
  const sandboxed = catalogue.plugins.filter((plugin) => official.of(plugin) !== 'yes');
  return new PluginFrames(await shippedFrameParts(), sandboxed);
}
