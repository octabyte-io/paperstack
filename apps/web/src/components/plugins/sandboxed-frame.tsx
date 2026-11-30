import type { RefObject } from 'react';

// The sandboxed frame of a plugin part that isn't official, as `SandboxedSection` places it: its
// tag, its one-time address code, the check for an address gone stale, and the room it may take
// in its panel.

/** A one-time random code for a frame's address, 32 hex digits. */
export function oneTimeCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** The least a filling frame is tall, in px, however little room its panel has left. */
const fillLeast = 240;

/**
 * The room left below the top of `box` in the panel it sits in, in px: down to the panel's bottom
 * padding, less 1 px for the edge of the card around it.
 */
export function roomBelow(box: HTMLElement): number {
  const panel = box.closest('[data-panel-body]');
  if (!panel) return fillLeast;
  const top = box.getBoundingClientRect().top - panel.getBoundingClientRect().top + panel.scrollTop;
  const padding = Number.parseFloat(getComputedStyle(panel).paddingBottom) || 0;
  return Math.max(fillLeast, Math.floor(panel.clientHeight - padding - top - 1));
}

/** The visible content height of the panel `frame` sits in (the page's, outside one). */
export function panelHeightOf(frame: HTMLIFrameElement | null): number {
  const panel = frame?.closest('[data-panel-body]') ?? document.documentElement;
  return panel.clientHeight;
}

/** Whether the frame page at `address` answers 404, as an address the plugin no longer has does. */
export async function answersNotFound(address: string): Promise<boolean> {
  try {
    return (await fetch(address)).status === 404;
  } catch {
    return false;
  }
}

/** The frame's tag: sandboxed with scripts and forms only, allowed no powerful feature at all. */
export function FrameTag({
  frameRef,
  address,
  title,
  height,
  greyed,
}: {
  frameRef: RefObject<HTMLIFrameElement | null>;
  address: string;
  title: string;
  /** Its height once drawn; hidden until then. */
  height: number | undefined;
  /** Greyed out, as while it doesn't answer. */
  greyed: boolean;
}) {
  return (
    <iframe
      ref={frameRef}
      title={title}
      src={address}
      sandbox="allow-scripts allow-forms"
      allow=""
      aria-hidden={height === undefined || undefined}
      // See-through with no edge, so the section sits on its card like a native one; hidden (but
      // still drawn, so the browser doesn't hold its page back) until its first draw.
      className={`col-start-1 row-start-1 block w-full border-0 bg-transparent ${height === undefined ? 'pointer-events-none absolute inset-x-0 top-0 h-24 opacity-0' : ''} ${greyed ? 'opacity-35 grayscale transition-opacity' : ''}`}
      style={height === undefined ? undefined : { height }}
    />
  );
}
