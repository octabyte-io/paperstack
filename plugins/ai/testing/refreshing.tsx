// AI's own helper for tests of its "AI suggestions" section: drawn as the app draws it, where each
// `refresh()` reads the document again and draws the section with a new document snapshot, and
// with a new `call` too, the strictest a host may be.
import type { TestSectionProps } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { useState } from 'react';

import ui from '../src/ui.js';

const SuggestionsSection = ui.sections.suggestions;

/** The section drawn with `props`, given a new document snapshot and `call` on each `refresh()`. */
export function RefreshingSection(props: TestSectionProps) {
  const [drawn, setDrawn] = useState(() => ({ document: props.document, call: props.call }));
  const { call } = props;
  const newCall: TestSectionProps['call'] = (name, input) => call(name, input);
  return (
    <SuggestionsSection
      {...props}
      document={drawn.document}
      call={drawn.call}
      refresh={() => {
        props.refresh();
        setDrawn({ document: { ...props.document }, call: newCall });
      }}
    />
  );
}
