// A version's file text, as the real api answers it, with the text each plugin handed in for it.
// Kept simple on purpose: the test environment reads no text out of files, so a version's file
// text is what the test set (read, or failed), else not read yet.
import { versionTextLimits } from '@paperstack/limits';
import type { Answer } from './answer.js';
import { documentOf } from './seen.js';
import { sightOf } from './sight.js';
import { versionOf } from './version-answers.js';
import { currentOf, type StoredVersion } from './world.js';

/** The most characters of a file's text an answer gives. */
const textMaxLength = versionTextLimits.mostCharacters;

/** The texts plugins handed in for `version`, by plugin name. */
const pluginTextsOf = (version: StoredVersion) =>
  [...version.pluginTexts]
    .toSorted(([a], [b]) => (a < b ? -1 : 1))
    .map(([plugin, { text, cut, savedAt }]) => ({ plugin, text, cut, savedAt: savedAt.shown }));

/** A version's file text as answers give it. */
function fileTextOf(version: StoredVersion) {
  const pluginTexts = pluginTextsOf(version);
  const { fileText } = version;
  if (fileText?.state !== 'read') {
    const state = fileText?.state ?? 'not_read_yet';
    return { versionNumber: version.number, state, text: '', cut: false, pluginTexts };
  }
  const characters = Array.from(fileText.text);
  return {
    versionNumber: version.number,
    state: 'read',
    text: characters.slice(0, textMaxLength).join(''),
    cut: characters.length > textMaxLength,
    pluginTexts,
  };
}

const getDocumentText: Answer = ({ world, caller, path }) => ({
  status: 200,
  body: fileTextOf(currentOf(documentOf(world, sightOf(world, caller), path.id ?? ''))),
});

const getDocumentVersionText: Answer = ({ world, caller, path }) => {
  const sight = sightOf(world, caller);
  const { version } = versionOf(world, sight, path.id ?? '', path.number ?? '', 'view');
  return { status: 200, body: fileTextOf(version) };
};

export const textAnswers: Readonly<Record<string, Answer>> = {
  getDocumentText,
  getDocumentVersionText,
};
