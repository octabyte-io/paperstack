import { describe, expect, it } from 'vitest';
import { randomTagColor, tagChipClasses, tagColorNames } from './tag-colors';

describe('tag colors', () => {
  it('lists the 12 color names in the picker order', () => {
    expect(tagColorNames).toEqual([
      'red',
      'orange',
      'amber',
      'lime',
      'green',
      'teal',
      'cyan',
      'blue',
      'indigo',
      'purple',
      'pink',
      'gray',
    ]);
  });

  // Light: the 100 wash behind 800 text (gray a softened 200 behind 700). Dark: the 400 shade at
  // about 15% behind 300 text.
  it.each([
    ['red', 'bg-red-100 text-red-800 dark:bg-red-400/15 dark:text-red-300'],
    ['orange', 'bg-orange-100 text-orange-800 dark:bg-orange-400/15 dark:text-orange-300'],
    ['amber', 'bg-amber-100 text-amber-800 dark:bg-amber-400/15 dark:text-amber-300'],
    ['lime', 'bg-lime-100 text-lime-800 dark:bg-lime-400/15 dark:text-lime-300'],
    ['green', 'bg-green-100 text-green-800 dark:bg-green-400/15 dark:text-green-300'],
    ['teal', 'bg-teal-100 text-teal-800 dark:bg-teal-400/15 dark:text-teal-300'],
    ['cyan', 'bg-cyan-100 text-cyan-800 dark:bg-cyan-400/15 dark:text-cyan-300'],
    ['blue', 'bg-blue-100 text-blue-800 dark:bg-blue-400/15 dark:text-blue-300'],
    ['indigo', 'bg-indigo-100 text-indigo-800 dark:bg-indigo-400/15 dark:text-indigo-300'],
    ['purple', 'bg-purple-100 text-purple-800 dark:bg-purple-400/15 dark:text-purple-300'],
    ['pink', 'bg-pink-100 text-pink-800 dark:bg-pink-400/15 dark:text-pink-300'],
    ['gray', 'bg-gray-200/70 text-gray-700 dark:bg-gray-400/15 dark:text-gray-300'],
  ] as const)('shows a %s chip in its light and dark classes', (color, classes) => {
    expect(tagChipClasses[color]).toBe(classes);
  });

  it('picks a random color from the 12', () => {
    const picked = new Set(Array.from({ length: 200 }, () => randomTagColor()));

    expect([...picked].every((color) => tagColorNames.includes(color))).toBe(true);
    expect(picked.size).toBeGreaterThan(1);
  });
});
