/** Where the viewer's previous/next buttons take it: the document above or below in the list. */
export type ViewerStep = 'previous' | 'next';

/** A key press, as far as the viewer's keys care. */
interface KeyPress {
  key: string;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

/** Where the viewer stands when a key is pressed. */
interface StepPlace {
  /** Whether the previous/next buttons show (they don't on phones). */
  buttons: boolean;
  /** Whether the key is typed into a field or picker, or moves inside some other arrow-key control. */
  typing: boolean;
  /** Whether a menu or picker list is open. */
  menuOpen: boolean;
  /** Whether Previous may go (not at the first document). */
  previous: boolean;
  /** Whether Next may go (not at the true end of the list). */
  next: boolean;
}

/**
 * What `press` does in the viewer at `place`: plain ← steps to the previous document and plain →
 * to the next. Nothing for any other key (↑, ↓, Page Up, Page Down and Space scroll the file), with
 * Ctrl, Alt, Cmd or Shift held (Alt+← stays the browser's Back), while typing or with a menu open,
 * while the buttons are hidden, or with nowhere to go.
 */
export function viewerKey(press: KeyPress, place: StepPlace): ViewerStep | undefined {
  if (press.ctrlKey || press.altKey || press.metaKey || press.shiftKey) return undefined;
  if (!place.buttons || place.typing || place.menuOpen) return undefined;
  switch (press.key) {
    case 'ArrowLeft':
      return place.previous ? 'previous' : undefined;
    case 'ArrowRight':
      return place.next ? 'next' : undefined;
    default:
      return undefined;
  }
}
