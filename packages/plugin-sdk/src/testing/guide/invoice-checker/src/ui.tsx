// The Invoice checker's section in the document's side panel: it runs the plugin's `invoice` call
// and says what it answered.
import { defineUI, Pill, type SectionProps } from '@octabyte-io/paperstack-plugin-sdk/ui';
import { useEffect, useState } from 'react';

function InvoiceSection({ document, call }: SectionProps) {
  const [answer, setAnswer] = useState<string>();
  useEffect(() => {
    void call('invoice', null).then((outcome) => {
      if (!outcome.ok) setAnswer(outcome.message);
      else if ((outcome.answer as { invoice: boolean }).invoice) setAnswer('Invoice');
      else setAnswer('Not an invoice');
    });
  }, [call, document.id]);
  return answer === undefined ? <p>Checking…</p> : <Pill>{answer}</Pill>;
}

export default defineUI({ sections: { invoice: InvoiceSection } });
