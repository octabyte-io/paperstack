'use client';

import { Button } from '@paperstack/ui/components/button';
import { OrganizationLogo } from '@paperstack/ui/components/organization-logo';
import { OrganizationMark } from '@paperstack/ui/components/organization-mark';
import { Pill } from '@paperstack/ui/components/pill';
import { CircleAlert, Trash2, Upload } from 'lucide-react';
import { useId, useRef } from 'react';
import type { LogoDraft } from '@/organization-form-state';

/** The file types the api accepts for a logo, for the file picker. */
const acceptedTypes = 'image/png,image/jpeg,image/webp,image/gif,image/svg+xml';

/** The frame's top-left corner as it looks in one theme: logo or letter tile, name, "PaperStack". */
function CornerPreview({
  theme,
  name,
  logoUrl,
}: {
  theme: 'light' | 'dark';
  name: string;
  logoUrl: string | null;
}) {
  return (
    <div
      className={`${theme} min-w-0 flex-1 rounded-ctl border border-line bg-canvas p-2 text-ink`}
    >
      <div className="flex h-12 items-center rounded-ctl border glass px-3">
        <OrganizationMark name={name} logoUrl={logoUrl} />
      </div>
    </div>
  );
}

/**
 * The form's Logo section: a large preview (the logo, a picked file shown from the browser, or the
 * first-letter tile), Upload (Replace once there is a logo) and Remove (only when there is one), the
 * hint, the logo's error, and the "How everyone sees it" preview of the frame corner in light and
 * dark. A picked or removed logo is only a draft until saved, so the preview says "Not saved".
 */
export function LogoField({
  name,
  savedLogoUrl,
  logo,
  onPick,
  onChange,
  error,
  disabled,
}: {
  /** The name as typed now, for the letter tile and the preview. */
  name: string;
  savedLogoUrl: string | null;
  logo: LogoDraft;
  /** A file was picked; the form decides whether to hold it. */
  onPick: (file: File) => void;
  onChange: (logo: LogoDraft) => void;
  error?: string;
  disabled: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const noteId = useId();
  const shown =
    logo.kind === 'kept' ? savedLogoUrl : logo.kind === 'removed' ? null : logo.previewUrl;
  const hasLogo = logo.kind === 'picked' || (logo.kind === 'kept' && savedLogoUrl !== null);

  return (
    <div>
      <div className="text-sm font-medium">Logo</div>
      <div className="mt-2 flex items-center gap-4">
        <div className="relative shrink-0">
          <OrganizationLogo name={name} logoUrl={shown} size="lg" />
          {logo.kind !== 'kept' && (
            <span className="absolute -bottom-2 left-1/2 -translate-x-1/2 rounded-full bg-surface">
              <Pill tone="warning">Not saved</Pill>
            </span>
          )}
        </div>
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              disabled={disabled}
              aria-describedby={noteId}
              onClick={() => input.current?.click()}
            >
              <Upload />
              {hasLogo ? 'Replace' : 'Upload'}
            </Button>
            {hasLogo && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={disabled}
                onClick={() => {
                  onChange(savedLogoUrl === null ? { kind: 'kept' } : { kind: 'removed' });
                }}
              >
                <Trash2 />
                Remove
              </Button>
            )}
          </div>
          <input
            ref={input}
            type="file"
            accept={acceptedTypes}
            tabIndex={-1}
            aria-hidden
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              // Cleared, so picking the same file again still counts.
              event.target.value = '';
              if (file) onPick(file);
            }}
          />
          <div id={noteId} className="space-y-0.5 text-label text-ink-2">
            <p>PNG, JPEG, WebP, GIF or SVG, up to 5 MB. Square works best.</p>
            {!hasLogo && <p>Without a logo, the first letter of the name is shown.</p>}
            {error !== undefined && (
              <p className="flex items-start gap-1.5 text-danger">
                <CircleAlert className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} />
                {error}
              </p>
            )}
          </div>
        </div>
      </div>
      <section className="mt-4">
        <h3 className="text-xs font-medium text-ink-2">How everyone sees it</h3>
        <div className="mt-1.5 flex flex-col gap-2 sm:flex-row">
          <CornerPreview theme="light" name={name} logoUrl={shown} />
          <CornerPreview theme="dark" name={name} logoUrl={shown} />
        </div>
      </section>
    </div>
  );
}
