// What the plugin does when something happens in PaperStack. Each event it hears is listed in
// manifest.json's "events", and the scope that lets it see the thing in its "scopes". Log lines
// name things by id only, never by a title or a file name: admins share logs when they ask for help.
import type { EventHandlers } from '@octabyte-io/paperstack-plugin-sdk';

export const events: EventHandlers = {
  'document.created': async (event, ctx) => {
    const document = await ctx.api.documents.get({ path: { id: event.subject.id } });
    ctx.log.info(`New document ${document.id} (${document.mimeType})`);
  },
};
