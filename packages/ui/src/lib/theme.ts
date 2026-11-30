/** How the app picks light or dark: follow the system, or a fixed choice. */
export type ThemeChoice = 'system' | 'light' | 'dark';

// Kept in sync with `themeScript`, which runs before React and can't import this module.
const themeKey = 'ps-theme';
const darkQuery = '(prefers-color-scheme: dark)';

/**
 * Runs in <head> before the page paints, so a stored or system dark theme never flashes light,
 * and applies the stored choice again each time the system switches between light and dark, so
 * every page follows the system while the choice is System, theme switch shown or not. Same rules
 * as `applyTheme`. Reduce transparency needs nothing here: it follows the system setting through
 * the stylesheet alone.
 */
export const themeScript = `(function(){try{var d=document.documentElement,q=matchMedia("${darkQuery}"),apply=function(){try{var t=localStorage.getItem("${themeKey}")||"system",dark=t==="dark"||(t==="system"&&q.matches);d.classList.toggle("dark",dark);d.style.colorScheme=dark?"dark":"light"}catch(e){}};apply();q.addEventListener("change",apply)}catch(e){}})()`;

function isThemeChoice(value: unknown): value is ThemeChoice {
  return value === 'system' || value === 'light' || value === 'dark';
}

/** The theme this browser stored, or the default: follow the system. */
export function readTheme(): ThemeChoice {
  try {
    const theme = localStorage.getItem(themeKey);
    return isThemeChoice(theme) ? theme : 'system';
  } catch {
    return 'system';
  }
}

/** Puts the theme on the page (the `dark` class on <html>). */
export function applyTheme(theme: ThemeChoice): void {
  const root = document.documentElement;
  const dark = theme === 'dark' || (theme === 'system' && matchMedia(darkQuery).matches);
  root.classList.toggle('dark', dark);
  root.style.colorScheme = dark ? 'dark' : 'light';
}

/** Applies the theme and remembers it in this browser. */
export function saveTheme(theme: ThemeChoice): void {
  applyTheme(theme);
  try {
    localStorage.setItem(themeKey, theme);
  } catch {
    // Storage blocked (private mode): the choice still applies until the page reloads.
  }
}
