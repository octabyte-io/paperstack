import { themeScript } from '@paperstack/ui/lib/theme';

/**
 * Applies the stored theme and Reduce transparency before the page paints. Put it in the root layout's
 * <head>, and give <html> `suppressHydrationWarning` (the script changes its classes before React loads).
 */
export function ThemeScript() {
  // Inline on purpose: it must run before the first paint, so it can't wait for a bundle. Static string, no user input.
  return <script dangerouslySetInnerHTML={{ __html: themeScript }} />;
}
