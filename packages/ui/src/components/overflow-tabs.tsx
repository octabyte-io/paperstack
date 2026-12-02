'use client';

import { ChevronDown } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { type LineSizes, howManyFit } from '../lib/fit-in-line';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from './dropdown-menu';
import { tabClass } from './filter-tabs';

/** One tab of an {@link OverflowTabs} strip. */
export interface OverflowTab<Value extends string> {
  value: Value;
  label: string;
  /** The tab's hover text, such as its full title when `label` is cut short. */
  title?: string | undefined;
}

/**
 * A strip of tabs on one line that never scrolls sideways: as many as fit, then a last "More ▾" tab
 * holding the rest in a menu, the first `kept` tabs always showing. A tab picked from "More ▾"
 * marks "More ▾" as the chosen tab, and its menu checks it. An invisible copy of every tab is
 * measured to decide, again whenever the strip's width changes, so a narrow panel shows fewer.
 * With `folded`, the tabs from that position on always sit under "More ▾", fitting or not.
 */
export function OverflowTabs<Value extends string>({
  label,
  tabs,
  kept = 0,
  folded,
  value,
  onChange,
}: {
  /** The strip's accessible name ("Show"). */
  label: string;
  tabs: readonly OverflowTab<Value>[];
  kept?: number;
  /** Where the tabs that always sit under "More ▾" start; none when every tab may show. */
  folded?: number | undefined;
  value: Value;
  onChange: (value: Value) => void;
}) {
  const strip = useRef<HTMLDivElement>(null);
  const copy = useRef<HTMLDivElement>(null);
  const [sizes, setSizes] = useState<LineSizes | null>(null);
  const measuredLabels = tabs.map((tab) => tab.label).join('\n');

  useLayoutEffect(() => {
    const box = strip.current;
    const measured = copy.current;
    if (!box || !measured) return;
    const measure = () => {
      const widths = Array.from(measured.children, (tab) => (tab as HTMLElement).offsetWidth);
      const moreWidth = widths.pop() ?? 0;
      const gap = Number.parseFloat(getComputedStyle(box).columnGap);
      setSizes({ widths, room: box.clientWidth, moreWidth, gap: Number.isNaN(gap) ? 0 : gap });
    };
    measure();
    // Without one to hear width changes (as in a bare test page), it is measured once.
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => {
      observer.disconnect();
    };
  }, [measuredLabels]);

  // The tabs that may show; an endless last one stands for those folded, so "More ▾" keeps its room.
  const open = Math.min(folded ?? tabs.length, tabs.length);
  const openSizes = sizes && {
    ...sizes,
    widths: open < tabs.length ? [...sizes.widths.slice(0, open), Infinity] : sizes.widths,
  };
  // Until the strip is measured (as on the server) every open tab shows and the strip clips the rest.
  const shownCount = openSizes ? Math.min(howManyFit(openSizes, kept), open) : open;
  const shown = tabs.slice(0, shownCount);
  const more = tabs.slice(shownCount);
  const moreChosen = more.some((tab) => tab.value === value);
  return (
    <div
      ref={strip}
      role="tablist"
      aria-label={label}
      className="relative flex flex-nowrap gap-1 overflow-hidden"
    >
      <div
        ref={copy}
        aria-hidden
        className="pointer-events-none invisible absolute top-0 left-0 flex w-max gap-1"
      >
        {tabs.map((tab) => (
          <span key={tab.value} className={tabClass(false)}>
            {tab.label}
          </span>
        ))}
        <span className={tabClass(false)}>
          More
          <ChevronDown aria-hidden className="size-3.5" />
        </span>
      </div>
      {shown.map((tab) => {
        const chosen = tab.value === value;
        return (
          <button
            key={tab.value}
            type="button"
            role="tab"
            aria-selected={chosen}
            title={tab.title}
            onClick={() => {
              onChange(tab.value);
            }}
            className={tabClass(chosen)}
          >
            {tab.label}
          </button>
        );
      })}
      {more.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger
            role="tab"
            aria-selected={moreChosen}
            className={`${tabClass(moreChosen)} data-popup-open:bg-hover`}
          >
            More
            <ChevronDown aria-hidden className="size-3.5" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuRadioGroup
              value={value}
              onValueChange={(chosen: Value) => {
                onChange(chosen);
              }}
            >
              {more.map((tab) => (
                <DropdownMenuRadioItem
                  key={tab.value}
                  value={tab.value}
                  closeOnClick
                  title={tab.title}
                >
                  {tab.label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}
