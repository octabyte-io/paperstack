// Shared Knip drawer: unused files, exports and dependencies fail the check.
/** @type {import('knip').KnipConfig} */
const config = {
  workspaces: {
    '.': {},
    'apps/api': {
      entry: [
        'src/main.ts',
        'src/cli/main.ts',
        'src/worker/main.ts',
        // The thumbnail converter, run as a process of its own.
        'src/thumbnails/thumbnail-converter.js',
        // The file text reader, run as a process of its own.
        'src/file-texts/text-reader.js',
        // The plugin runner, each plugin's own process.
        'src/plugins/plugin-runner.js',
        // The fake Sentry-format receiver, run as a service of its own in the smoke stack.
        'src/testing/fake-sentry/serve-fake-sentry.ts',
        'src/api-docs/emit-scalar-metafile.ts',
        'src/openapi/emit-openapi.ts',
        'src/plugins/emit-official-plugin-ui.ts',
        'src/plugins/emit-built-in-plugins.ts',
      ],
      // The file text reader's plain JavaScript, so the libraries it imports count as used.
      project: ['src/**/*.ts', 'src/file-texts/*.js'],
      // The font text thumbnails are drawn in, Scalar's browser bundle the API docs page serves,
      // the example plugins, whose built files the build fingerprints and the tests copy, OCR,
      // which the image build copies into the built-in plugins place, and the parts of every
      // plugin frame page: files found by their path, never imported; and the notices generator,
      // which the image build runs.
      ignoreDependencies: [
        'dejavu-fonts-ttf',
        '@paperstack/plugin-frame',
        '@scalar/api-reference',
        '@paperstack/plugin-auto-tag',
        '@paperstack/plugin-hello',
        '@paperstack/plugin-ocr',
        '@paperstack/third-party-notices',
      ],
      // Poppler's PDF text reader and PostgreSQL's pg_dump and pg_restore (a backup's database
      // copy, made and opened), installed on the machine (poppler-utils, postgresql18-client), not
      // from npm.
      ignoreBinaries: ['pdftotext', 'pg_dump', 'pg_restore'],
    },
    'apps/web': {
      // pdf.js's worker, found by its path: `pdfjs-dist` comes with react-pdf (which pins its
      // version) and is hoisted for pnpm, so it is not listed on its own.
      ignoreDependencies: ['pdfjs-dist'],
      // The smoke test's browser tests, `pnpm scaffold-check`'s one click and `pnpm guide-shots`'s
      // pictures, each on its own config.
      playwright: {
        config: [
          'playwright.config.ts',
          'playwright.scaffold-check.config.ts',
          'playwright.guide-shots.config.ts',
        ],
      },
    },
    'packages/storage': {
      entry: ['src/index.ts'],
      project: ['src/**/*.ts'],
    },
    'packages/limits': {
      entry: ['src/index.ts'],
      project: ['src/**/*.ts'],
    },
    'packages/error-reports': {
      entry: ['src/index.ts'],
      project: ['src/**/*.ts'],
    },
    'packages/document-rules': {
      entry: ['src/index.ts'],
      project: ['src/**/*.ts'],
    },
    'packages/link-rule': {
      entry: ['src/index.ts'],
      project: ['src/**/*.ts'],
    },
    'packages/preview-rule': {
      entry: ['src/index.ts'],
      project: ['src/**/*.ts'],
    },
    'packages/plugin-data': {
      // Entries of their own for `ctx.db` (and the one a plugin without data gets), so a plugin
      // process that keeps no data never loads the rest.
      entry: ['src/index.ts', 'src/organization-database.ts', 'src/no-plugin-data.ts'],
      project: ['src/**/*.ts'],
    },
    'packages/search-words': {
      entry: ['src/index.ts'],
      project: ['src/**/*.ts'],
    },
    'packages/api-client': {
      // Besides the three entries, the type tests (`*.test-d.ts`), which Vitest finds by name, and
      // the example script the package ships.
      entry: ['src/index.ts', 'src/node/index.ts', 'src/**/*.test-d.ts', 'examples/*.ts'],
      project: ['src/**/*.ts', 'examples/*.ts'],
    },
    'packages/plugin-sdk': {
      // Besides the five entries and `/core` (the workspace-only entry the api and web read), the
      // type tests (`*.test-d.ts`), which Vitest finds by name, and the Frost components' code the
      // build makes the `/ui` entry's components from.
      entry: [
        'src/index.ts',
        'src/manifest/index.ts',
        'src/core/index.ts',
        'src/data/index.ts',
        'src/ui/index.ts',
        'src/testing/index.ts',
        'src/**/*.test-d.ts',
        'ui-kit/index.ts',
      ],
      project: ['src/**/*.{ts,tsx}', 'scripts/*.ts', 'ui-kit/*.{ts,tsx}'],
    },
    'packages/plugin-frame': {
      // The frame starter code, bundled by the build; the build's stylesheet imports the Frost
      // theme and Tailwind from CSS and reads Inter's font file by its path.
      entry: ['src/starter.ts'],
      project: ['src/**/*.ts', 'scripts/*.ts'],
      ignoreDependencies: ['@fontsource-variable/inter', '@paperstack/ui', 'tailwindcss'],
    },
    'packages/plugin-dev': {
      // Besides the command's entry, the watch mode `paperstack dev` runs and the UI build setting
      // our own tooling imports.
      entry: ['src/main.ts', 'src/watch-plugin.ts', 'src/ui-build.ts'],
      project: ['src/**/*.ts'],
    },
    'packages/third-party-notices': {
      project: ['src/**/*.ts'],
      // The standard license texts, read as files by their path, never imported.
      ignoreDependencies: ['spdx-license-list'],
    },
    'packages/create-paperstack-plugin': {
      entry: ['src/main.ts'],
      project: ['src/**/*.ts'],
    },
    'plugins/ai': {
      // The fake AI server as a service of its own, run by compose.smoke.yaml, never imported.
      entry: ['testing/serve-fake-ai.ts'],
    },
    'plugins/auto-tag': {
      entry: ['src/index.ts'],
      project: ['src/**/*.ts'],
    },
    'plugins/hello': {
      entry: ['src/index.ts'],
      project: ['src/**/*.ts'],
    },
    'plugins/pdf-folder': {
      entry: ['src/index.ts'],
      project: ['src/**/*.ts'],
    },
    'plugins/word-count': {
      entry: ['src/index.ts'],
      project: ['src/**/*.ts'],
    },
    'packages/ui': {},
    'packages/config': {
      entry: ['*.js'],
    },
  },
};

export default config;
