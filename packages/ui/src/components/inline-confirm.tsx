'use client';

import { cn } from 'cn';
import { LoaderCircle } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Button } from './button';

/**
 * A button that asks "are you sure" in place before acting ("Delete item" → "Delete this item?"
 * with "Keep item" and "Yes, delete item"), for a panel where a pop-up would be too much. Asking moves focus to the safe answer; backing out moves it back to the button. The
 * action's answer calls `onConfirm` and shows a spinner while `busy`. A `danger` one asks in red, for
 * an action that shuts something off. A `compact` one fits in a table row: small buttons, no full
 * width.
 */
export function InlineConfirm({
  label,
  icon,
  question,
  children,
  confirmLabel,
  backLabel,
  busy = false,
  danger = false,
  compact = false,
  onConfirm,
}: {
  /** The button's text before asking ("Delete item"). */
  label: string;
  icon?: ReactNode;
  /** The question asked in place ("Delete this item?"). */
  question: string;
  /** What will happen, under the question: a short line, or a few as block elements. */
  children?: ReactNode;
  /** The answer that acts ("Yes, delete item"). */
  confirmLabel: string;
  /** The answer that backs out ("Keep item"). */
  backLabel: string;
  busy?: boolean;
  /** Asks in red, with a red answer that acts. */
  danger?: boolean;
  /** Small, for a table row instead of a panel. */
  compact?: boolean;
  onConfirm: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const askRef = useRef<HTMLButtonElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const asked = useRef(false);

  useEffect(() => {
    if (asking) backRef.current?.focus();
    else if (asked.current) askRef.current?.focus();
    asked.current = asking;
  }, [asking]);

  if (!asking) {
    return (
      <Button
        ref={askRef}
        size={compact ? 'sm' : 'lg'}
        className={compact ? undefined : 'w-full'}
        onClick={() => {
          setAsking(true);
        }}
      >
        {icon}
        {label}
      </Button>
    );
  }
  return (
    <div
      role="group"
      aria-label={question}
      className={cn(
        'rounded-ctl border',
        compact ? 'max-w-xs p-2' : 'p-3',
        danger ? 'border-danger/30 bg-danger/10' : 'border-line bg-surface-2',
      )}
    >
      <p className="text-sm font-medium">{question}</p>
      {children !== undefined && <div className="mt-0.5 text-sm text-ink-2">{children}</div>}
      <div className="mt-3 flex flex-wrap justify-end gap-2">
        <Button
          ref={backRef}
          size={compact ? 'sm' : undefined}
          disabled={busy}
          onClick={() => {
            setAsking(false);
          }}
        >
          {backLabel}
        </Button>
        <Button
          variant={danger ? 'danger' : 'primary'}
          size={compact ? 'sm' : undefined}
          disabled={busy}
          focusableWhenDisabled
          onClick={onConfirm}
        >
          {busy && <LoaderCircle className="animate-spin" />}
          {confirmLabel}
        </Button>
      </div>
    </div>
  );
}
