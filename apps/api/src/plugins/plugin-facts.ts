import type { PluginManifest } from '@octabyte-io/paperstack-plugin-sdk/manifest';
import { factLinesOf as judgedLinesOf } from '@paperstack/document-rules';
import type { PluginFactLines } from './plugin-calls.schemas.js';

// Plugin facts (ADR 0107): a fact line's value is what one `read` call answers for its key, the
// call answering an object from line keys to text or null. Each line is judged on its own, so a
// value too long or of the wrong shape fails only that line, never the others or the call. The
// rule is shared with the plugin SDK's test environment, which tells authors why a line failed;
// the api answers only that it did.

/**
 * The fact lines of `manifest` that call `call` answers, each judged from the call's `answer`: its
 * text, or null to hide it; failed when the answer isn't an object, or the line's value is missing,
 * neither text nor null, over 200 characters, or not one line. Undefined when no fact line names
 * the call.
 */
export function factLinesOf(
  manifest: PluginManifest,
  call: string,
  answer: unknown,
): PluginFactLines | undefined {
  const judged = judgedLinesOf(manifest.ui?.facts ?? [], call, answer);
  if (judged === undefined) return undefined;
  return Object.fromEntries(
    Object.entries(judged).map(([key, line]) => [
      key,
      'failed' in line ? { failed: true as const } : { value: line.value },
    ]),
  );
}
