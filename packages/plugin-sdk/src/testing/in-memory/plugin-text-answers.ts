// A plugin handing in its text for a version, as the real api keeps it: one text per version for
// each plugin, by the plugin's name from its token, tidied as plain text and cut to fit, by the
// api's own rules, replacing the plugin's own earlier text and never another's or the file
// text. A change sends `version.text_saved`, which the plugin that handed the text in never hears;
// the same text again changes nothing and keeps its saved time.
import { firstCharacters, tidyPlainText } from '@paperstack/document-rules';
import { megabytes, versionTextLimits } from '@paperstack/limits';
import type { Answer } from './answer.js';
import { Refusal } from './refusal.js';
import { sightOf } from './sight.js';
import { versionOf } from './version-answers.js';
import {
  type Caller,
  type StoredDocument,
  type StoredPluginText,
  type StoredVersion,
  type WhichVersion,
  versionForTest,
  type World,
} from './world.js';

/** A plugin, by its name, as the doer of a change it made. */
type PluginDoer = Extract<Caller, { kind: 'plugin' }>;

/**
 * Keeps `sent` as `plugin`'s text for `version` of `document`: tidied and cut, replacing its own
 * earlier text, sending `version.text_saved` when it changed. Answers the text as kept.
 */
function handIn(
  world: World,
  plugin: PluginDoer,
  document: StoredDocument,
  version: StoredVersion,
  sent: string,
): StoredPluginText {
  const tidy = tidyPlainText(sent);
  const text = firstCharacters(tidy, versionTextLimits.mostCharacters);
  const cut = text.length < tidy.length;
  const kept = version.pluginTexts.get(plugin.name);
  if (kept?.text === text && kept.cut === cut) return kept;
  const saved = { text, cut, savedAt: world.now() };
  version.pluginTexts.set(plugin.name, saved);
  world.send(plugin, {
    name: 'version.text_saved',
    subject: { kind: 'document', id: document.id },
    data: { versionId: version.id, plugin: plugin.name },
  });
  return saved;
}

const setPluginText: Answer = ({ world, caller, path, body }) => {
  // Only a plugin token gets here: the front door refuses a person with `403 plugin_only`.
  if (caller.kind !== 'plugin') {
    throw new Error('Plugin text came from something other than a plugin');
  }
  if (Buffer.byteLength(JSON.stringify(body)) > versionTextLimits.mostHandInBytes) {
    throw new Refusal(
      'text_too_large',
      `The text is larger than ${megabytes(versionTextLimits.mostHandInBytes)}, so nothing was saved.`,
    );
  }
  const sight = sightOf(world, caller);
  const { document, version } = versionOf(world, sight, path.id ?? '', path.number ?? '', 'edit');
  const saved = handIn(world, caller, document, version, (body as { text: string }).text);
  return {
    status: 200,
    body: { plugin: caller.name, cut: saved.cut, savedAt: saved.savedAt.shown },
  };
};

/**
 * Keeps `text` as plugin `plugin`'s text for the version `named` of document `documentId` (its
 * current one if none), as if that plugin had handed it in, by the api's rules.
 */
export function setPluginTextFor(
  world: World,
  documentId: string,
  plugin: string,
  text: string,
  named?: WhichVersion,
): void {
  const { document, version } = versionForTest(world, documentId, named);
  const doer: PluginDoer = {
    kind: 'plugin',
    name: plugin,
    user: { id: crypto.randomUUID(), name: plugin, deactivated: false },
    scopes: ['documents:write'],
  };
  handIn(world, doer, document, version, text);
}

export const pluginTextAnswers: Readonly<Record<string, Answer>> = { setPluginText };
