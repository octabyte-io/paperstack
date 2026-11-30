// The PDF tagger, the small plugin the Developer guide's "Testing your plugin" page tests (and
// "How a plugin works" and "Events" quote): it tags each new PDF with the tag its settings name, tags the PDFs already there from its command (or the selected ones from
// its list action), answers its section, tab and fact line whether a document has the tag, and
// counts the tagged documents for its settings section.
import { PaperStackError } from '@octabyte-io/paperstack-api-client';

import {
  type CallFacts,
  definePlugin,
  GiveUp,
  type HandlerContext,
} from '@octabyte-io/paperstack-plugin-sdk';

interface Settings {
  readonly tagName: string;
}

type Context = HandlerContext<Settings>;

/** The tag named `name`: the one there is, or a new one; looked up again when another made it. */
async function tagNamed(ctx: Context, name: string) {
  const found = async () =>
    (await ctx.api.tags.list({ query: { name } })).items.find((tag) => tag.name === name);
  try {
    return (await found()) ?? (await ctx.api.tags.create({ body: { name } }));
  } catch (error) {
    const made = error instanceof PaperStackError && error.code === 'tag_name_taken';
    const tag = made ? await found() : undefined;
    if (tag) return tag;
    throw error;
  }
}

/** Tags document `id` when it is a PDF; a refusal for a scope it lacks gives up at once. */
async function tagIfPdf(ctx: Context, id: string): Promise<void> {
  const document = await ctx.api.documents.get({ path: { id } });
  if (document.mimeType !== 'application/pdf') return;
  try {
    const tag = await tagNamed(ctx, ctx.settings.tagName);
    await ctx.api.documents.addTag({ path: { id, tagId: tag.id } });
  } catch (error) {
    if (error instanceof PaperStackError && error.code === 'insufficient_scope') {
      throw new GiveUp(`Can’t tag document ${id}: ${error.detail}`);
    }
    throw error;
  }
  ctx.log.info(`Tagged document ${id}`);
}

/** Whether the document `call` runs on has the tag; a settings call runs on none. */
async function isTagged(ctx: Context, call: CallFacts): Promise<boolean> {
  if (call.where !== 'document') return false;
  const document = await ctx.api.documents.get({ path: { id: call.documentId } });
  return document.tags.some((tag) => tag.name === ctx.settings.tagName);
}

export default definePlugin<Settings>({
  events: {
    'document.created': (event, ctx) => tagIfPdf(ctx, event.subject.id),
  },
  jobs: {
    'tag-existing': {
      items: async (_input, ctx) =>
        (await ctx.api.documents.list({ query: { limit: 100 } })).items.map(({ id }) => id),
      run: (id, _input, ctx) => tagIfPdf(ctx, id),
    },
  },
  calls: {
    tagged: async (call, ctx) => ({ tagged: await isTagged(ctx, call) }),
    facts: async (call, ctx) => ({
      pdf: (await isTagged(ctx, call)) ? ctx.settings.tagName : null,
    }),
    count: async (_call, ctx) => {
      const { items } = await ctx.api.documents.list({ query: { limit: 100 } });
      const tagged = items.filter((document) =>
        document.tags.some((tag) => tag.name === ctx.settings.tagName),
      );
      return { tagged: tagged.length };
    },
  },
});
