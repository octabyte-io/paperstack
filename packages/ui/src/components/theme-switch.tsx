'use client';

import { themeChoices, useTheme } from '@paperstack/ui/lib/use-theme';

/**
 * A small segmented control for System, Light and Dark: glass on its own (the top-right corner of a
 * page or the top bar), `flat` inside a menu that is already glass.
 */
export function ThemeSwitch({ flat = false }: { flat?: boolean }) {
  const [theme, setTheme] = useTheme();
  return (
    <div
      role="group"
      aria-label="Theme"
      className={`flex rounded-ctl border p-0.5 ${flat ? 'border-line' : 'glass'}`}
    >
      {themeChoices.map(({ value, label, icon: Icon }) => {
        const current = theme === value;
        return (
          <button
            key={value}
            type="button"
            title={`${label} theme`}
            aria-label={`${label} theme`}
            aria-pressed={current}
            onClick={() => {
              setTheme(value);
            }}
            className={`grid size-7 place-items-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-accent/50 ${current ? 'bg-selected text-ink' : 'text-ink-3 hover:text-ink'}`}
          >
            <Icon className="size-3.5" strokeWidth={1.75} />
          </button>
        );
      })}
    </div>
  );
}
