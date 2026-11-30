'use client';

import { cn } from '@paperstack/ui/lib/cn';
import {
  type CSSProperties,
  type ReactNode,
  type Ref,
  type RefObject,
  useLayoutEffect,
  useState,
} from 'react';
import { createPortal } from 'react-dom';

/** The gap between the field and its drop-down, in pixels. */
const gap = 6;

/**
 * Where the desktop drop-down floats: fixed, right under `field` (as wide as it, or at `at`
 * pixels from its left), no taller than the window leaves below it. Follows the field as the page
 * scrolls or the window resizes.
 */
function useUnder(field: RefObject<HTMLElement | null>, at: number | undefined, on: boolean) {
  const [box, setBox] = useState<DOMRect>();
  useLayoutEffect(() => {
    if (!on) return;
    const measure = () => {
      setBox(field.current?.getBoundingClientRect());
    };
    measure();
    window.addEventListener('scroll', measure, true);
    window.addEventListener('resize', measure);
    return () => {
      window.removeEventListener('scroll', measure, true);
      window.removeEventListener('resize', measure);
    };
  }, [field, on]);
  if (!box) return undefined;
  const top = box.bottom + gap;
  const style: CSSProperties = {
    position: 'fixed',
    top,
    left: box.left + (at ?? 0),
    maxHeight: `min(70dvh, 28rem, ${String(Math.max(window.innerHeight - top - gap, 0))}px)`,
  };
  if (at === undefined) style.width = box.width;
  return style;
}

/**
 * The filter field's drop-down, a glass menu: floating under `field`, or on phones (`phone`) a
 * sheet rising from the bottom over a scrim, named `label` ("Filter"); a tap on the scrim closes
 * it (`onClose`). A chip's menu is a small one under its chip, `at` pixels from the field's left.
 * Both go to the page's end, so the page's content card never cuts them off; `sheet` reaches them.
 */
export function FilterDropDown({
  phone,
  field,
  sheet,
  label = 'Filter',
  at,
  onClose,
  children,
}: {
  phone: boolean;
  field: RefObject<HTMLElement | null>;
  sheet: Ref<HTMLDivElement>;
  label?: string;
  at?: number | undefined;
  onClose: () => void;
  children: ReactNode;
}) {
  const under = useUnder(field, at, !phone);
  if (!phone) {
    return createPortal(
      <div
        ref={sheet}
        data-filter-sheet
        style={under}
        className={cn(
          'fixed z-50 overflow-y-auto rounded-pop glass-strong p-1 text-sm text-ink shadow-xl',
          // Unmeasured yet: kept out of sight for the moment before it is placed.
          !under && 'invisible',
          at !== undefined && 'w-72',
        )}
      >
        {children}
      </div>,
      document.body,
    );
  }
  return createPortal(
    <>
      <div aria-hidden className="fixed inset-0 z-50 bg-scrim" onMouseDown={onClose} />
      <div
        ref={sheet}
        data-filter-sheet
        role="dialog"
        aria-label={label}
        className="fixed inset-x-0 bottom-0 z-50 max-h-[70dvh] overflow-y-auto rounded-t-panel glass-strong p-2 pb-[max(env(safe-area-inset-bottom),0.5rem)] text-sm text-ink shadow-2xl"
      >
        <p className="px-2.5 pt-2 pb-1 text-base font-semibold">{label}</p>
        {children}
      </div>
    </>,
    document.body,
  );
}
