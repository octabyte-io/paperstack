// AI's own helpers for tests of its "AI suggestions" section, drawn with `sectionProps()`.
import type { TestSectionProps } from '@octabyte-io/paperstack-plugin-sdk/testing';

/** What PaperStack answers a call on a document gone to the trash. */
const gone = { code: 'document_not_found', message: 'No document with this id.' };

/**
 * `props`'s `call`, as if the document went to the trash at the first decision: from the first
 * `decide` call on, every call is answered as on a gone document.
 */
export function trashedAtFirstDecision(props: TestSectionProps): TestSectionProps['call'] {
  let trashed = false;
  return async (name, input) => {
    if (name === 'decide') trashed = true;
    if (trashed) return { ok: false, ...gone };
    return props.call(name, input);
  };
}
