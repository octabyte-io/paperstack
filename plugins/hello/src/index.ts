// Hello, the example plugin: it says hello in the worker's log from each step, and to the person
// who runs its `hello` call on a document. Copy this folder as
// a first plugin. PaperStack runs the built `dist/index.js` (package.json's `main`) and supplies
// its own copy of the SDK, so the SDK is only a dev and peer dependency.
import { definePlugin, type PluginContext } from '@octabyte-io/paperstack-plugin-sdk';

/** Writes which step Hello is at, and where, to the worker's log. */
const sayHello = (ctx: PluginContext, state: string) => {
  ctx.log.info(`Hello ${ctx.plugin.version} is ${state} in organization ${ctx.organization.id}`);
};

export default definePlugin({
  onInstall: async (ctx) => {
    sayHello(ctx, 'installed');
  },
  onEnable: async (ctx) => {
    sayHello(ctx, 'on');
  },
  onDisable: async (ctx) => {
    sayHello(ctx, 'off');
  },
  calls: {
    // A read call: PaperStack checked the person may view the document before this runs.
    hello: async ({ person }) => ({ message: `Hello, ${person.name}!` }),
  },
});
