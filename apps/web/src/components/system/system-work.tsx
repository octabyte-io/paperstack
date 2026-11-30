'use client';

import { LabelledSection } from '@paperstack/ui/components/labelled-section';
import { type ReactNode, useState } from 'react';
import type { RetryableQueue } from '@/failed-queue-items';
import type { SystemQueues, ThingThatNeedsYou } from '@/system-queues';
import { BackgroundWork } from './background-work';
import { FailedItemsPanel } from './failed-items';
import { ThingsNeedYou } from './things-need-you';

/**
 * The parts of Settings → System that open a queue's failed items: the "things need you" box on
 * top ("See and retry"), then `children` (the Status and Error reports sections), then the
 * Background work table (a core row), and the floating panel from the right they open.
 */
export function SystemWork({
  things,
  queues,
  children,
}: {
  things: ThingThatNeedsYou[];
  queues: SystemQueues;
  children: ReactNode;
}) {
  const [opened, setOpened] = useState<RetryableQueue>();
  return (
    <>
      <ThingsNeedYou things={things} onOpen={setOpened} />
      {children}
      <LabelledSection
        title="Background work"
        help="Work PaperStack does after an upload. Open a row to see what failed and retry it."
      >
        <BackgroundWork queues={queues.queues} plugins={queues.plugins} onOpen={setOpened} />
      </LabelledSection>
      <FailedItemsPanel
        queue={opened}
        onClose={() => {
          setOpened(undefined);
        }}
      />
    </>
  );
}
