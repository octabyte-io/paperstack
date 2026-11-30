// Shared Prettier drawer. Tailwind classes are sorted by the plugin.
// The plugin path is resolved from this package, so workspaces don't need it installed.
import { fileURLToPath } from 'node:url';

/** @type {import('prettier').Config} */
const config = {
  singleQuote: true,
  printWidth: 100,
  plugins: [fileURLToPath(import.meta.resolve('prettier-plugin-tailwindcss'))],
};

export default config;
