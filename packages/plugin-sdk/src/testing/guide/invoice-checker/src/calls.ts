// What the Invoice checker's side-panel section asks: whether the document it sits on is an
// invoice, by the same rule the event handler tags with.
import type { PluginCalls } from '@octabyte-io/paperstack-plugin-sdk';

import { isInvoice } from './invoice.js';

export const calls: PluginCalls = {
  invoice: async (call, ctx) => {
    if (call.where !== 'document') return { invoice: false };
    const document = await ctx.api.documents.get({ path: { id: call.documentId } });
    return { invoice: isInvoice(document.title) };
  },
};
