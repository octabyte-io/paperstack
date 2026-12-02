# Developer guide

The Developer guide is for Maya, who builds plugins for PaperStack or writes scripts that call its
API.

## Pick your starting point

- **Write a plugin.** A plugin runs inside PaperStack: it hears **Events** (such as a document
  being added), calls the API, and can add buttons and sections on the document page to the app. Start with
  Build your first plugin: it takes you from an empty folder to a tested, built plugin.
- **Write a script.** A script runs anywhere and calls PaperStack's API with an access token, for
  example to file every invoice from a scanner folder. Start with Calling the API, then
  Authentication.

## The references

This guide explains; two references hold every detail:

- **Your PaperStack's API docs**, at `/api/docs` on your own PaperStack. They list every endpoint
  and every Event with its data. While you run `npm run dev` on a plugin, they are at
  `http://127.0.0.1:3000/api/docs`.
- **The plugin SDK itself.** There is no separate reference site: the types of
  `@octabyte-io/paperstack-plugin-sdk`, with their doc comments, are the reference for
  `definePlugin`, the context (`ctx`) and the test environment, and your editor shows them as you
  type. The manifest's JSON Schema (`manifest.schema.json` in the same package, which the
  scaffold's `manifest.json` already names) checks your manifest as you type and explains every
  field.

## Pages

1. [Build your first plugin](first-plugin.md)
2. [How a plugin works](how-a-plugin-works.md)
3. [Events](events.md)
4. [Calling the API](calling-the-api.md)
5. [Authentication](authentication.md)
6. [UI extensions](ui-extensions.md)
7. [Testing your plugin](testing.md)
8. [Publishing](publishing.md)
9. [New PaperStack versions](new-paperstack-versions.md)

- [Licensing](../licensing.md): what the licenses let you do with PaperStack and its parts.
