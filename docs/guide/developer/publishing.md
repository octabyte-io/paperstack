# Publishing

There is no plugin store: you publish a plugin by putting one file, its **Plugin archive**,
somewhere the people who run a PaperStack can download it. This page shows how to make that file,
how to number its versions, what to say about its license, and what your README and release notes
must tell the admin.

## Make the plugin archive

Build the plugin, then pack its built folder into `<name>-<version>.tar.gz`, with the folder at the
top. For a plugin named `word-count` at version `1.2.0`, in the plugin's project folder:

```sh
npm run build
tar -czf word-count-1.2.0.tar.gz -C build word-count
```

`npm run build` writes the ready-to-run folder `build/word-count/`; the `tar` line packs that folder
and nothing else, so unpacking the archive gives one `word-count` folder. That is all an admin needs:
they unpack it into their plugins folder as the Server guide's
[Plugins](../server/plugins.md#install-a-plugin-archive) page shows.

## Put it where people can download it

The usual place is a release of the plugin's own GitHub repository: tag the version, make a release
for that tag and attach the archive to it. With the GitHub command line:

```sh
git tag v1.2.0
git push origin v1.2.0
gh release create v1.2.0 word-count-1.2.0.tar.gz --notes-file release-notes.md
```

Any download place works just as well: another Git host's release page, your own website, or a
shared drive inside your company for a plugin that is only for your own PaperStack.

Never publish a plugin to npm. PaperStack never installs plugins from npm, and the scaffold keeps
`"private": true` in `package.json` so `npm publish` refuses. The SDK and the dev tools come from
npm; your plugin does not.

Putting the plugin's source in a public repository is a good idea for an open-source plugin, so
others can read and fix it, but it is not needed: an admin installs only the archive.

## Number its versions

Plugin versions follow [semantic versioning](https://semver.org): `<major>.<minor>.<patch>`.

- **Patch** (`1.2.0` → `1.2.1`): a bug fix.
- **Minor** (`1.2.1` → `1.3.0`): a new feature, which works without the admin doing anything.
- **Major** (`1.3.0` → `2.0.0`): the admin must act, or something is dropped. For example the
  plugin asks for a new scope (it waits until an Owner or Admin approves it), needs another plugin,
  has a new required setting, or no longer does something it did.

Write the same version in `manifest.json` and in `package.json`, and tag the release `v<version>`
in git, such as `v1.2.0`.

## Keep the PaperStack range

The manifest's `paperstack` says which PaperStack versions the plugin fits. Keep the range the
scaffold wrote: `^<major>.<minor>.0`, such as `^1.4.0`, the PaperStack version you
started with or any later 1.x, so the plugin runs on as many installs as it can. Raise it only when
the plugin starts to use something a newer PaperStack added, and then only to that version: a
plugin that uses an endpoint added in 1.6 says `^1.6.0`. [How a plugin works](how-a-plugin-works.md#the-paperstack-versions-a-plugin-fits)
explains the range, and [New PaperStack versions](new-paperstack-versions.md) what a new version of
PaperStack means for your plugin.

## Choose a license

A new plugin has no license (`"license": "UNLICENSED"` in `package.json`): nobody else may use it
yet. A plugin only for your own organization's PaperStack can stay `UNLICENSED`. Before you share it, pick a license, add a `LICENSE` file with its text and name it in
`package.json`, for example `"license": "MIT"`. Any license is fine, closed source and paid
included; the [Licensing](../licensing.md#plugins) page has the few rules that apply to plugins.

## Tell admins how to install it

Give the plugin's README a short "Install" part with the line that unpacks your archive, and link
to PaperStack's own steps, which also cover restarting, installing, turning on and approving. For
example:

````md
## Install

Download `word-count-1.2.0.tar.gz` from the release page, then, next to your PaperStack's
`compose.yaml`, run:

```sh
tar -xzf word-count-1.2.0.tar.gz -C plugins/
```

and finish as the Server guide's [Plugins](https://github.com/octabyte-io/paperstack/blob/v1.4.0/docs/guide/server/plugins.md#install-a-plugin-archive) page says.
````

Also list the settings the plugin needs there, and the plugins it needs: the admin fills in the
settings on the plugin's page in Settings → Plugins.

## Write release notes

An admin reads the release notes before updating. Besides what's new and what's fixed, always call
out:

- **new scopes**: the new version waits until an Owner or Admin approves them;
- **newly needed plugins** (its manifest's `requires`): until they run in the organization, the
  plugin is held off;
- **newly required settings**: until someone fills them in, the plugin can't be turned on.

PaperStack 1.0 has no update check: it doesn't tell an admin that a plugin has a new version. Tell
your users to watch the release page (on GitHub: Watch → Custom → Releases) to hear about new
versions.
