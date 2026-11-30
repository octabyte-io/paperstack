import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

// src/index.ts
import { definePlugin as definePlugin2 } from "@octabyte-io/paperstack-plugin-sdk";

// ../src/index.ts
import { definePlugin } from "@octabyte-io/paperstack-plugin-sdk";
var sayHello = (ctx, state) => {
  ctx.log.info(`Hello ${ctx.plugin.version} is ${state} in organization ${ctx.organization.id}`);
};
var src_default = definePlugin({
  onInstall: async (ctx) => {
    sayHello(ctx, "installed");
  },
  onEnable: async (ctx) => {
    sayHello(ctx, "on");
  },
  onDisable: async (ctx) => {
    sayHello(ctx, "off");
  },
  calls: {
    // A read call: PaperStack checked the person may view the document before this runs.
    hello: async ({ person }) => ({ message: `Hello, ${person.name}!` })
  }
});

// src/index.ts
var index_default = definePlugin2({
  ...src_default,
  events: {
    "document.created": async (event, ctx) => {
      ctx.log.info(`Hello heard that document ${event.subject.id} was created`);
    }
  }
});
export {
  index_default as default
};
