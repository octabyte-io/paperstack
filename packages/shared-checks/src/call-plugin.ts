// The tiny test-only plugin the call checks run, in the test environment and on the api's real
// plugin stack, as plain JavaScript, so both sides run the very same code. Its calls answer a
// greeting with what they were handed and the document's title, read as the plugin, unless the
// input's `does` asks them to throw, give up, or answer what PaperStack refuses to hand on. Its
// settings call, `tidy`, answers the facts it was handed, on no document. Its `facts` call, which
// its three fact lines name, answers the input's `answer` as it is, so a check can hand PaperStack
// any fact answer to judge.

export const callPlugin = {
  manifest: {
    name: 'call-checker',
    version: '1.0.0',
    displayName: 'Call checker',
    paperstack: '*',
    scopes: ['documents:read'],
    events: [],
    calls: [
      { key: 'greet', label: 'Greet', kind: 'read' },
      { key: 'stamp', label: 'Stamp', kind: 'change' },
      { key: 'inspect', label: 'Inspect', kind: 'change', needs: 'audit.view' },
      { key: 'absent', label: 'Absent', kind: 'read' },
      { key: 'tidy', label: 'Tidy', kind: 'change', where: 'settings' },
      { key: 'facts', label: 'Facts', kind: 'read' },
    ],
    ui: {
      facts: [
        { key: 'kind', label: 'Kind', call: 'facts' },
        { key: 'size', label: 'Size', call: 'facts' },
        { key: 'pages', label: 'Pages', call: 'facts' },
      ],
    },
  },
  /** The plugin's `index.js`: one import of the SDK, then its default export. */
  code: `import { GiveUp } from '@octabyte-io/paperstack-plugin-sdk';

const greet = async (call, ctx) => {
  const does = call.input?.does;
  if (does === 'throws') throw new Error('The greeting service is busy');
  if (does === 'gives-up') throw new GiveUp('This document has no text to greet yet');
  if (does === 'answers-big') return { text: 'x'.repeat(65 * 1024) };
  if (does === 'answers-date') return { when: new Date() };
  if (does === 'answers-nothing') return undefined;
  const document = await ctx.api.documents.get({ path: { id: call.documentId } });
  return {
    greeting: 'Hello, ' + call.person.name,
    role: call.person.role,
    title: document.title,
    input: call.input,
  };
};

const tidy = async (call) => ({
  where: call.where,
  documentId: call.documentId,
  role: call.person.role,
  input: call.input,
});

const facts = async (call) => call.input?.answer;

export default {
  calls: { greet, stamp: greet, inspect: greet, tidy, facts },
};
`,
} as const;
