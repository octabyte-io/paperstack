import { Card } from '@paperstack/ui/components/card';
import { SideDrawer } from '@paperstack/ui/components/side-drawer';
import type { ReactNode } from 'react';

/**
 * Marks an element in `topBar` (such as an opened phone search box) as taking the whole bar on
 * phones while `fills`: spread its props on the element.
 */
export const fillsBar = (fills: boolean) => ({ 'data-fills-bar': fills || undefined });

/**
 * Classes for a part of the top bar that hides on phones while an element in `topBar` marked with
 * `fillsBar` takes the whole bar. (Tailwind reads classes as written, so the mark is spelled out.)
 */
export const hiddenWhileBarFilled = 'max-sm:group-has-[[data-fills-bar]]/bar:hidden';

/**
 * The Frost frame every app screen sits in: a floating glass top bar (`brand`, then `topBar`), a
 * floating glass sidebar (from `md` up; a drawer behind a ☰ button on phones) and the page on a
 * solid content card. On phones an element in `topBar` marked with `fillsBar` hides the ☰ button and
 * the brand, taking the whole bar. An optional `strip` (such as a `FrameStrip`) sits right under the top bar.
 */
export function AppShell({
  brand,
  topBar,
  sidebar,
  strip,
  children,
}: {
  brand: ReactNode;
  topBar: ReactNode;
  sidebar: ReactNode;
  strip?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-dvh flex-col">
      <div aria-hidden className="fixed inset-0 -z-10 app-bg" />
      <header className="sticky top-0 z-40 px-3 pt-3">
        <div className="group/bar flex h-14 items-center gap-2 rounded-panel border glass px-3 sm:gap-3">
          <div className={`contents ${hiddenWhileBarFilled}`}>
            <SideDrawer header={brand}>{sidebar}</SideDrawer>
            {brand}
          </div>
          {topBar}
        </div>
      </header>
      {strip}
      <div className="flex flex-1 gap-3 p-3">
        <aside className="sticky top-20 hidden h-[calc(100dvh-5.75rem)] w-60 shrink-0 flex-col overflow-y-auto rounded-panel border glass p-2.5 md:flex">
          {sidebar}
        </aside>
        <main className="min-w-0 flex-1">
          <Card className="flex min-h-full flex-col overflow-clip">{children}</Card>
        </main>
      </div>
    </div>
  );
}
