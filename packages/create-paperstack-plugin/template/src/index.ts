// {{displayName}}: what PaperStack runs. It hands each part of the plugin to definePlugin, which
// PaperStack reads after the build (`npm run build`) turns this into `dist/index.js`.
import { definePlugin } from '@octabyte-io/paperstack-plugin-sdk';

import { calls } from './calls.js';
import { events } from './events.js';

export default definePlugin({ events, calls });
