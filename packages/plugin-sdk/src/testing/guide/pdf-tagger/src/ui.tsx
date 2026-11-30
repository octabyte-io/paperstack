// The PDF tagger's screens: its section (and its tab, drawn the same) says whether the document
// has the tag, as its `tagged` call answers; its settings section how many documents have it.
import { useEffect, useState } from 'react';

import {
  defineUI,
  type SectionProps,
  type SettingsSectionProps,
} from '@octabyte-io/paperstack-plugin-sdk/ui';

function TaggedSection({ document, call }: SectionProps) {
  const [shown, setShown] = useState('Checking…');
  useEffect(() => {
    void call('tagged', null).then((outcome) => {
      if (!outcome.ok) setShown(outcome.message);
      else setShown((outcome.answer as { tagged: boolean }).tagged ? 'Tagged' : 'Not tagged');
    });
  }, [call, document.id]);
  return <p>{shown}</p>;
}

function Overview({ call }: SettingsSectionProps) {
  const [shown, setShown] = useState('Counting…');
  useEffect(() => {
    void call('count', null).then((outcome) => {
      if (!outcome.ok) setShown(outcome.message);
      else setShown(`${String((outcome.answer as { tagged: number }).tagged)} documents tagged`);
    });
  }, [call]);
  return <p>{shown}</p>;
}

export default defineUI({
  sections: { tagged: TaggedSection },
  tabs: { details: TaggedSection },
  settingsSections: { overview: Overview },
});
