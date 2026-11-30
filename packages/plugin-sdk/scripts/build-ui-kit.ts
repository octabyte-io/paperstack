// Builds the code of the `/ui` entry's Frost components from PaperStack's own UI package into
// `dist/ui/components.js`, in place of the empty file TypeScript writes for their promised types.
// React stays out: a plugin brings its own when testing, and in a page the build setting maps the
// whole entry to the web app's copy.
import { build, type Plugin } from 'esbuild';

import { saveMetafile, withMetafile } from './metafile.ts';

const react = ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client'];

// A library written as CommonJS `require`s React, which an ES module can't do; such a require gets
// an ES module that passes React's own exports on instead.
const reactForRequire: Plugin = {
  name: 'react-for-require',
  setup(hooks) {
    hooks.onResolve({ filter: /^react(-dom)?(\/.*)?$/ }, (args) =>
      args.kind === 'require-call'
        ? { path: args.path, namespace: 'react-for-require' }
        : { path: args.path, external: true },
    );
    hooks.onLoad({ filter: /.*/, namespace: 'react-for-require' }, (args) => ({
      contents: `export * from ${JSON.stringify(args.path)};`,
      loader: 'js',
    }));
  },
};

const result = await build({
  entryPoints: [new URL('../ui-kit/index.ts', import.meta.url).pathname],
  outfile: new URL('../dist/ui/components.js', import.meta.url).pathname,
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2024',
  jsx: 'automatic',
  external: react,
  plugins: [reactForRequire],
  define: { 'process.env.NODE_ENV': '"production"' },
  legalComments: 'none',
  logLevel: 'warning',
  ...withMetafile,
});
saveMetafile('ui-kit', result);
