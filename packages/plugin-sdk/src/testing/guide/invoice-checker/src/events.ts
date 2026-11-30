// What the Invoice checker does when a document is added: it reads the document through the API
// and tags it "invoice" when its title says so.
import type { EventHandlers, HandlerContext } from '@octabyte-io/paperstack-plugin-sdk';

import { isInvoice } from './invoice.js';

/** The tag "invoice": the one there is (names match ignoring case), or a new one. */
async function invoiceTag(ctx: HandlerContext) {
  const { items } = await ctx.api.tags.list({ query: { name: 'invoice' } });
  return items[0] ?? (await ctx.api.tags.create({ body: { name: 'invoice' } }));
}

export const events: EventHandlers = {
  'document.created': async (event, ctx) => {
    const document = await ctx.api.documents.get({ path: { id: event.subject.id } });
    if (!isInvoice(document.title)) return;
    const tag = await invoiceTag(ctx);
    await ctx.api.documents.addTag({ path: { id: document.id, tagId: tag.id } });
    ctx.log.info(`Tagged document ${document.id} as an invoice`);
  },
};
