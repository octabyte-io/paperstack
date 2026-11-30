'use client';

import { Button } from '@paperstack/ui/components/button';
import { CopyCheck } from 'lucide-react';
import { Warning } from '@/components/uploads/duplicate-rows';
import type { VersionWarning, WarningAction, WarningButton } from '@/version-duplicate';

/** The main button stands out, Cancel stays quiet, the rest are plain. */
function variantOf({ action, main }: WarningButton) {
  if (main) return 'primary';
  return action === 'cancel' ? 'ghost' : 'secondary';
}

/**
 * The "Upload new version" pop-up's warning about a picked file that is a Duplicate: amber, one
 * sentence (the kept document and the trash as links when the match is elsewhere), then the
 * buttons it offers in order, the main one stressed: Choose another file for the current
 * version's own file, Restore vN then Upload anyway for an older version's, else Upload anyway;
 * Cancel on every one. `on` says what each button does.
 */
export function VersionDuplicateWarning({
  warning,
  on,
}: {
  warning: VersionWarning;
  on: Record<WarningAction, () => void>;
}) {
  return (
    <div
      role="alert"
      className="flex items-start gap-3 rounded-ctl border border-warning/30 bg-warning/10 p-3 text-sm"
    >
      <CopyCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" strokeWidth={1.75} />
      <div className="min-w-0 flex-1">
        <Warning parts={warning.parts} className="text-ink" />
        <div className="mt-2 flex flex-wrap gap-2">
          {warning.buttons.map((button) => (
            <Button
              key={button.action}
              size="sm"
              variant={variantOf(button)}
              onClick={on[button.action]}
            >
              {button.label}
            </Button>
          ))}
        </div>
      </div>
    </div>
  );
}
