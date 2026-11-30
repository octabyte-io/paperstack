// Word count, the example community plugin: it isn't on PaperStack's list of official plugins, so
// its one section, in a document's details panel, runs in a sandboxed frame (see `ui.tsx`). It has
// no server work at all, so its server code is empty: no events, jobs, commands, settings, calls or
// plugin data. Copy this folder as a template for a plugin that only shows something.
import { definePlugin } from '@octabyte-io/paperstack-plugin-sdk';

export default definePlugin({});
