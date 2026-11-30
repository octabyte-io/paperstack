import type { components } from '@/lib/api/schema.gen';

/** One of the 12 tag colors, by name; each theme shows its own readable shade of it. */
export type TagColor = components['schemas']['Tag']['color'];

/**
 * Each color's soft-tint chip, the one source for every tag chip: in light mode a pale wash (the
 * 100 shade, gray a softened 200) behind dark text (800, gray 700); in dark mode a faint glow (the
 * 400 shade at 15%) behind light text (300).
 */
export const tagChipClasses: Record<TagColor, string> = {
  red: 'bg-red-100 text-red-800 dark:bg-red-400/15 dark:text-red-300',
  orange: 'bg-orange-100 text-orange-800 dark:bg-orange-400/15 dark:text-orange-300',
  amber: 'bg-amber-100 text-amber-800 dark:bg-amber-400/15 dark:text-amber-300',
  lime: 'bg-lime-100 text-lime-800 dark:bg-lime-400/15 dark:text-lime-300',
  green: 'bg-green-100 text-green-800 dark:bg-green-400/15 dark:text-green-300',
  teal: 'bg-teal-100 text-teal-800 dark:bg-teal-400/15 dark:text-teal-300',
  cyan: 'bg-cyan-100 text-cyan-800 dark:bg-cyan-400/15 dark:text-cyan-300',
  blue: 'bg-blue-100 text-blue-800 dark:bg-blue-400/15 dark:text-blue-300',
  indigo: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-400/15 dark:text-indigo-300',
  purple: 'bg-purple-100 text-purple-800 dark:bg-purple-400/15 dark:text-purple-300',
  pink: 'bg-pink-100 text-pink-800 dark:bg-pink-400/15 dark:text-pink-300',
  gray: 'bg-gray-200/70 text-gray-700 dark:bg-gray-400/15 dark:text-gray-300',
};

/**
 * Each color's solid dot, for color pickers and one-line tag lists: the theme's tag colours
 * (`--tag-<name>` in `frost-theme.css`), which plugin screens use too.
 */
export const tagDotClasses: Record<TagColor, string> = {
  red: 'bg-tag-red',
  orange: 'bg-tag-orange',
  amber: 'bg-tag-amber',
  lime: 'bg-tag-lime',
  green: 'bg-tag-green',
  teal: 'bg-tag-teal',
  cyan: 'bg-tag-cyan',
  blue: 'bg-tag-blue',
  indigo: 'bg-tag-indigo',
  purple: 'bg-tag-purple',
  pink: 'bg-tag-pink',
  gray: 'bg-tag-gray',
};

/** The 12 color names, in the order a color picker shows them. */
export const tagColorNames = Object.keys(tagChipClasses) as TagColor[];

/** One of the 12 colors, picked at random (a new tag's starting color). */
export const randomTagColor = (): TagColor =>
  tagColorNames[Math.floor(Math.random() * tagColorNames.length)] ?? 'gray';
