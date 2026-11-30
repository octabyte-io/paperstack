// Word count's plugin UI file: its "Word count" section in a document's details panel, under Tags.
// Word count isn't an official plugin, so PaperStack draws this section in a sandboxed frame: it
// reaches nothing but PaperStack's page, and reads the open document's file text through `api` as
// the person looking (never more than they may see, and never a limited document). The words are
// counted here, in the frame, and counted again for every new document snapshot the page hands
// over, such as after moving to another document or the file being read again. It draws with
// plain elements and the app's colour variables, so light and dark follow.
import { defineUI, type SectionProps } from '@octabyte-io/paperstack-plugin-sdk/ui';
import { type CSSProperties, useEffect, useState } from 'react';

import { wordsLine } from './words.js';

const line: CSSProperties = { padding: '0.5rem 0.75rem', margin: 0 };
const quiet: CSSProperties = { ...line, color: 'var(--ink-3)' };

/** What the section shows: nothing yet, the words line, or why it can't say. */
type Shown =
  { kind: 'counting' } | { kind: 'counted'; line: string } | { kind: 'failed'; line: string };

/** What the section says when reading the file text was refused or failed with `error`. */
function failureLine(error: unknown): string {
  // A document the plugin may not see answers 404, as any hidden document does. The api-client's
  // refusal is told by its name, as a UI file carries no copy of the api-client to compare with.
  const refused = error instanceof Error && error.name === 'PaperStackError';
  if (refused && 'status' in error && error.status === 404) {
    return 'Word count can’t see this document: it is limited, or in a limited folder.';
  }
  return 'Couldn’t read the words in this file';
}

function CountSection({ document, person, api }: SectionProps) {
  const [shown, setShown] = useState<Shown>({ kind: 'counting' });
  useEffect(() => {
    let gone = false;
    setShown({ kind: 'counting' });
    api.documents.getText({ path: { id: document.id } }).then(
      (fileText) => {
        if (!gone) setShown({ kind: 'counted', line: wordsLine(fileText, person.language) });
      },
      (error: unknown) => {
        if (!gone) setShown({ kind: 'failed', line: failureLine(error) });
      },
    );
    return () => {
      gone = true;
    };
  }, [api, document, person.language]);

  if (shown.kind === 'counting') return <p style={quiet}>Counting…</p>;
  return <p style={shown.kind === 'counted' ? line : quiet}>{shown.line}</p>;
}

export default defineUI({ sections: { count: CountSection } });
