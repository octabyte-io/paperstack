// The plugin's settings, as its manifest lists them: the tag that sends a document on, and the
// folder it goes into. It can't read Auto-tag's settings, so both names are its own. PaperStack
// fills `ctx.settings` with the saved values, else the manifest's defaults.

/** The shape of `ctx.settings`: every setting has a default, so none is ever missing. */
export interface PdfFolderSettings {
  readonly tagName: string;
  readonly folderName: string;
}

/** A name as PaperStack saves it: spaces trimmed at both ends. */
export const trimmed = (name: string) => name.trim();
