// The dev package's `/ui-build` entry: PaperStack's build setting for a plugin UI file, used by
// `paperstack build` and imported by our own tooling (the sandbox frame, the official plugins' UI
// builds). It promises plugin authors nothing and is not in the Plugin SDK, because how a plugin is
// built belongs to the PaperStack version. A page may hold only one React, so the file never
// carries its own: its `react`, `react/jsx-runtime` and `/ui` imports become reads from one shared
// object the web app fills with its own copies before it loads any plugin UI file.

/** The name of the shared object on the page (`globalThis[sharedObjectName]`). */
export const sharedObjectName = '__paperstackPluginUI';

/** The imports read from the shared object, each under its own name there. */
export const sharedModules = [
  'react',
  'react/jsx-runtime',
  '@octabyte-io/paperstack-plugin-sdk/ui',
] as const;

const namespace = 'paperstack-shared';
const filter = new RegExp(
  `^(${sharedModules.map((name) => name.replaceAll('/', '\\/')).join('|')})$`,
);

/** The parts of esbuild's plugin build the setting uses; esbuild's own type fits it. */
interface BuildHooks {
  initialOptions: { jsx?: 'transform' | 'preserve' | 'automatic' };
  onResolve(
    options: { filter: RegExp },
    callback: (args: { path: string }) => { path: string; namespace: string },
  ): void;
  onLoad(
    options: { filter: RegExp; namespace: string },
    callback: (args: { path: string }) => { contents: string; loader: 'js' },
  ): void;
}

/** A build setting in esbuild's plugin shape. */
export interface PluginUIBuild {
  name: string;
  setup(build: BuildHooks): void;
}

/**
 * The build setting for a plugin UI file, for esbuild's `plugins` list:
 * `build({ entryPoints: ['src/ui.tsx'], bundle: true, format: 'esm', plugins: [pluginUIBuild()] })`.
 * JSX uses React's automatic runtime unless the build says otherwise.
 */
export function pluginUIBuild(): PluginUIBuild {
  return {
    name: 'paperstack-plugin-ui',
    setup(build) {
      build.initialOptions.jsx ??= 'automatic';
      build.onResolve({ filter }, ({ path }) => ({ path, namespace }));
      build.onLoad({ filter: /.*/, namespace }, ({ path }) => ({
        loader: 'js',
        // Read when the file loads, so a page that hasn't filled the object gets a clear error.
        contents: [
          `const shared = globalThis[${JSON.stringify(sharedObjectName)}];`,
          `if (shared === undefined) throw new Error('This plugin UI file runs only inside a PaperStack page.');`,
          `module.exports = shared[${JSON.stringify(path)}];`,
        ].join('\n'),
      }));
    },
  };
}
