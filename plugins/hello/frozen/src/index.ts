// Hello as the frozen built folder holds it: Hello's own hooks and call, bundled in by
// `paperstack build`, plus a handler for new documents, so the folder has every part a built
// plugin folder can have (see ../README.md).
import { definePlugin } from '@octabyte-io/paperstack-plugin-sdk';

import hello from '../../src/index.js';

export default definePlugin({
  ...hello,
  events: {
    'document.created': async (event, ctx) => {
      ctx.log.info(`Hello heard that document ${event.subject.id} was created`);
    },
  },
});
