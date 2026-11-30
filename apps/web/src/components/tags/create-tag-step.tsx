'use client';

import { Button } from '@paperstack/ui/components/button';
import { ArrowLeft, LoaderCircle } from 'lucide-react';
import { useId, useState } from 'react';
import { ColorSwatches } from '@/components/tags/color-swatches';
import { TagChip } from '@/components/tags/tag-chip';
import { createStepView, makeTag, type NewTag, newTagStep } from '@/document-tags';
import type { DocumentTag } from '@/tag-line';
import { tagNameMaxLength } from '@/tag-limits';

/**
 * The second step of "Create '…'": the name (starting on `name`), the 12 colors with one picked at
 * random, a live preview chip, and Create. Create makes the tag (or finds the one a colleague just
 * made with that name) and hands it to `onMade`; ← or Esc goes back to the matches with `onBack`.
 */
export function CreateTagStep({
  name,
  onMade,
  onBack,
}: {
  name: string;
  onMade: (tag: DocumentTag) => void;
  onBack: () => void;
}) {
  const [step, setStep] = useState<NewTag>(() => newTagStep(name));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const { preview, ready } = createStepView(step);
  const nameId = useId();
  const problemId = useId();

  const create = () => {
    if (busy || !ready) return;
    setBusy(true);
    void makeTag(step).then((outcome) => {
      setBusy(false);
      if (outcome.kind === 'made') onMade(outcome.tag);
      else setProblem(outcome.message);
    });
  };

  return (
    <div
      role="group"
      aria-label="New tag"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        event.nativeEvent.stopImmediatePropagation(); // The panel hears Esc on the document.
        onBack();
      }}
      className="space-y-3 p-2"
    >
      <button
        type="button"
        onClick={onBack}
        className="flex items-center gap-1.5 rounded-ctl text-xs text-ink-2 hover:text-ink"
      >
        <ArrowLeft aria-hidden className="size-3.5" /> New tag
      </button>
      <div>
        <label htmlFor={nameId} className="mb-1 block text-xs text-ink-3">
          Name
        </label>
        <input
          id={nameId}
          autoFocus
          value={step.name}
          maxLength={tagNameMaxLength}
          aria-invalid={problem !== undefined}
          aria-describedby={problem ? problemId : undefined}
          onChange={(event) => {
            setStep({ ...step, name: event.target.value });
            setProblem(undefined);
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            create();
          }}
          className="h-8 w-full rounded-ctl border border-line bg-surface px-2.5 text-sm outline-none focus:ring-2 focus:ring-accent/50"
        />
      </div>
      <div>
        <p className="mb-1.5 text-xs text-ink-3">
          Color · <span className="text-ink-2 capitalize">{step.color}</span>
        </p>
        <ColorSwatches
          value={step.color}
          onPick={(color) => {
            setStep({ ...step, color });
          }}
          narrow
        />
      </div>
      <div className="flex min-w-0 items-center gap-2 rounded-ctl bg-surface-2 px-2.5 py-2">
        <span className="text-xs text-ink-3">Preview</span>
        <TagChip name={preview.name} color={preview.color} />
      </div>
      {problem && (
        <p id={problemId} role="alert" className="text-xs text-danger">
          {problem}
        </p>
      )}
      <Button
        variant="primary"
        disabled={busy || !ready}
        focusableWhenDisabled
        onClick={create}
        className="w-full"
      >
        {busy && <LoaderCircle className="animate-spin" />}
        Create
      </Button>
    </div>
  );
}
