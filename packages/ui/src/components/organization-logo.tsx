'use client';

import { useState } from 'react';

const sizes = {
  md: 'size-7 text-sm',
  lg: 'size-16 text-2xl',
};

const letters = new Intl.Segmenter();

/** The first letter of a name, as a capital ("acme" → "A"); a whole emoji counts as one letter. */
function firstLetter(name: string): string {
  const [first] = letters.segment(name.trim());
  return first?.segment.toUpperCase() ?? '';
}

/**
 * An organization's logo tile: the logo image when there is a `logoUrl`, otherwise the first letter
 * of its name on a tile in the theme's primary colour. An image that fails to load (such as an old
 * logo address in a tab left open) falls back to the letter tile, never a broken image.
 */
export function OrganizationLogo({
  name,
  logoUrl,
  size = 'md',
}: {
  name: string;
  logoUrl: string | null;
  size?: keyof typeof sizes;
}) {
  // The address that failed, so a new logo address is tried again.
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  if (logoUrl !== null && logoUrl !== failedUrl) {
    return (
      <img
        src={logoUrl}
        alt=""
        // An image that failed before the page became interactive fired its error unheard.
        ref={(img) => {
          if (img?.complete && img.naturalWidth === 0) setFailedUrl(logoUrl);
        }}
        onError={() => {
          setFailedUrl(logoUrl);
        }}
        className={`shrink-0 rounded-ctl object-contain ${sizes[size]}`}
      />
    );
  }
  return (
    <span
      aria-hidden
      className={`grid shrink-0 place-items-center rounded-ctl bg-primary font-semibold text-primary-ink ${sizes[size]}`}
    >
      {firstLetter(name)}
    </span>
  );
}
