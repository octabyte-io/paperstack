import shared from '@paperstack/config/prettier';

/** @type {import('prettier').Config} */
export default {
  ...shared,
  // Lets the Tailwind plugin sort the Frost classes (`bg-glass`, `text-ink`, ...) like built-in ones.
  tailwindStylesheet: './packages/ui/src/styles/globals.css',
};
