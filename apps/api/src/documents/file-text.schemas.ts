import { z } from 'zod';

/** Where reading a version's file stands: its words saved, not read yet, or failed for good. */
const FileTextState = z.enum(['read', 'not_read_yet', 'failed']);

export type FileTextState = z.infer<typeof FileTextState>;

/** What a plugin's text for a version says about itself, as handing it in answers (ADR 0116). */
export const PluginTextSaved = z
  .object({
    /** The fixed name of the plugin that handed the text in. */
    plugin: z.string(),
    /** Whether the text kept is shorter than the text handed in, as `cut` on file text. */
    cut: z.boolean(),
    /** When the plugin last handed in different text for the version. */
    savedAt: z.iso.datetime(),
  })
  .meta({ id: 'PluginTextSaved' });

export type PluginTextSaved = z.infer<typeof PluginTextSaved>;

/** The words one plugin handed in for a version (plugin text, ADR 0114). */
const PluginText = PluginTextSaved.extend({
  /** The words, tidied, at most the first 1,000,000 characters; empty when the plugin found none. */
  text: z.string(),
}).meta({ id: 'PluginText' });

/** Handing in a plugin's text for a version. */
export const PluginTextBody = z
  .strictObject({
    /** The words the plugin found; empty when it read the file fine and found none. */
    text: z.string(),
  })
  .meta({ id: 'PluginTextBody' });

export type PluginTextBody = z.infer<typeof PluginTextBody>;

/** A version's file text (ADR 0027), or why it has none to give, and its plugin texts. */
export const FileText = z
  .object({
    /** The version whose file was read. */
    versionNumber: z.number().int().positive(),
    /**
     * `read`: its words are in `text` (a file with no words, such as a scanned page, reads as
     * empty); `not_read_yet`: the file is still waiting to be read; `failed`: its words couldn't be
     * read, and won't be tried again.
     */
    state: FileTextState,
    /** The words read from the file, tidied, at most its first 1,000,000 characters; empty unless `read`. */
    text: z.string(),
    /**
     * Whether `text` is shorter than the file's words: cut at 1,000,000 characters, or shorter
     * still when its words were too many to keep.
     */
    cut: z.boolean(),
    /** The text each plugin handed in for the version, by plugin name; empty when none did. */
    pluginTexts: z.array(PluginText),
  })
  .meta({ id: 'FileText' });

export type FileText = z.infer<typeof FileText>;
