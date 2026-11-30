'use client';

import { Button } from '@paperstack/ui/components/button';
import { Fact, Facts } from '@paperstack/ui/components/facts';
import { FloatingPanel } from '@paperstack/ui/components/floating-panel';
import { Pill } from '@paperstack/ui/components/pill';
import { useNow } from '@paperstack/ui/lib/use-now';
import Link from 'next/link';
import { useState } from 'react';
import { Warning } from '@/components/uploads/duplicate-rows';
import { useKeptDocument } from '@/components/uploads/use-kept-document';
import { NamedUser } from '@/components/named-user';
import { formatSize } from '@/document-format';
import { panelAddress } from '@/document-link';
import { formatMoment } from '@/time-format';
import type { DuplicateMatch } from '@/upload-answer';
import type { UploadLine } from '@/upload-line';
import { duplicateWarningOf, keptFacts, type ReviewAnswer, reviewStep } from '@/upload-panel-view';

const linkClass = 'font-medium text-accent underline-offset-2 hover:underline';

/** A card's small heading, like the details panel's. */
function CardHeading({ children }: { children: string }) {
  return (
    <h3 className="mt-4 mb-1 text-xs font-medium tracking-wide text-ink-3 uppercase">{children}</h3>
  );
}

/**
 * The kept document a Duplicate matches: its title (a link to it), version, folder, and who
 * saved the matching version and when (who moved it to the trash and when, with an "In the trash" tag and the way
 * to restore it from there, when it is trashed).
 */
function KeptCard({ match }: { match: DuplicateMatch }) {
  const document = useKeptDocument(match);
  const now = useNow();
  const facts = keptFacts(match, document?.folder);
  const when = document && now && formatMoment(document.when, now);
  return (
    <section aria-label="Kept document">
      <CardHeading>Kept document</CardHeading>
      <Facts>
        <Fact name="Title">
          <Link href={panelAddress('/', match.documentId)} className={linkClass}>
            {match.title}
          </Link>
        </Fact>
        <Fact name="Version">{facts.version}</Fact>
        {facts.folder !== undefined && <Fact name="Folder">{facts.folder}</Fact>}
        {document && (
          <>
            <Fact name={document.event}>
              <time dateTime={document.when} title={when?.full}>
                {when?.label}
              </time>
            </Fact>
            <Fact name="By">
              <NamedUser user={document.who} />
            </Fact>
          </>
        )}
      </Facts>
      {facts.trash && (
        <p className="mt-2 flex flex-wrap items-center gap-2 text-sm">
          <Pill tone="warning">{facts.trash.tag}</Pill>
          <Link href={facts.trash.restore.href} className={linkClass}>
            {facts.trash.restore.text}
          </Link>
        </p>
      )}
    </section>
  );
}

/**
 * The Review panel: a floating panel from the right that walks the Duplicates waiting for an
 * answer one at a time ("1 of 3"): its warning, then the person's file next to the kept document
 * (or, for a file matching an earlier one of the batch, the warning alone), with Skip / Upload
 * anyway and a "Do the same for the other N" tick box. It reads and answers the same
 * upload line as the panel's rows, so an answer in one place shows in the other. It shows nothing
 * once no Duplicate waits.
 */
export function ReviewDuplicates({
  line,
  open,
  onAnswer,
  onClose,
}: {
  line: UploadLine;
  open: boolean;
  onAnswer: (answer: ReviewAnswer) => void;
  onClose: () => void;
}) {
  const [walked, setWalked] = useState<readonly string[]>([]);
  const [forOthers, setForOthers] = useState(false);
  const step = open ? reviewStep(line, walked) : undefined;
  if (step && step.walked !== walked) setWalked(step.walked);
  // Closed: the next Review starts a walk of its own, with the tick box clear.
  if (!open && walked.length > 0) setWalked([]);
  if (!open && forOthers) setForOthers(false);
  const name = step?.file.file.name ?? '';
  const answer = (choice: 'skip' | 'uploadAnyway') => {
    if (!step) return;
    onAnswer(step.answer(choice, forOthers));
    setForOthers(false);
  };
  return (
    <FloatingPanel
      open={step !== undefined}
      onClose={onClose}
      label={`Review ${name}`}
      title={step ? `Review · ${step.position}` : 'Review'}
      closeLabel="Close review"
    >
      {step && (
        <div className="text-sm">
          <Warning parts={duplicateWarningOf(step.file)} className="mt-3 text-ink-2" />
          <section aria-label="Your file">
            <CardHeading>Your file</CardHeading>
            <Facts>
              <Fact name="Name">{name}</Fact>
              <Fact name="Size">{formatSize(step.file.file.size)}</Fact>
              {step.file.file.folder && <Fact name="Going to">{step.file.file.folder.name}</Fact>}
            </Facts>
          </section>
          {step.file.matches[0] && <KeptCard match={step.file.matches[0]} />}
          {step.sameForOthers && (
            <label className="mt-4 flex items-center gap-2">
              <input
                type="checkbox"
                className="size-4 cursor-pointer accent-accent"
                checked={forOthers}
                onChange={(event) => {
                  setForOthers(event.target.checked);
                }}
              />
              {step.sameForOthers}
            </label>
          )}
          <div className="mt-4 flex gap-2">
            <Button
              variant="primary"
              onClick={() => {
                answer('skip');
              }}
            >
              Skip
            </Button>
            <Button
              onClick={() => {
                answer('uploadAnyway');
              }}
            >
              Upload anyway
            </Button>
          </div>
        </div>
      )}
    </FloatingPanel>
  );
}
