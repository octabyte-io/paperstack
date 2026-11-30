// The small stroked icons AI's "AI suggestions" section draws (✓, ×, ↺, a lock), inline SVG on
// the text's own colour, as no icon set of ours is here.

/** ✓ */
export const tick = 'M2 6.5 4.75 9 10 3';
/** × */
export const cross = 'M3 3l6 6M9 3 3 9';
/** ↺ */
export const back = 'M3.5 4.5H8a2.5 2.5 0 0 1 0 5H5M3.5 4.5 5.5 2.5M3.5 4.5l2 2';
/** A padlock. */
export const padlock = 'M4 5.5V4a2 2 0 0 1 4 0v1.5M2.75 5.5h6.5v4.75h-6.5z';

/** A stroked icon of `path`, `size` pixels wide (else 10): hidden, or an image named `name`. */
export function Icon({ path, name, size = 10 }: { path: string; name?: string; size?: number }) {
  return (
    <svg
      {...(name === undefined ? { 'aria-hidden': true } : { role: 'img', 'aria-label': name })}
      width={size}
      height={size}
      viewBox="0 0 12 12"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={path} />
    </svg>
  );
}
