// The Invoice checker, the plugin the Developer guide's "Build your first plugin" builds: each
// code block of that page is a copy of part of these files. It is a guide example only, shipped
// nowhere.
import { definePlugin } from '@octabyte-io/paperstack-plugin-sdk';

import { calls } from './calls.js';
import { events } from './events.js';

export default definePlugin({ events, calls });
