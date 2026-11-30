# Plugin code runs only in the worker, each plugin in a process of its own

The api never loads a plugin's JavaScript: it reads a plugin's folder only as data (its manifest, which must be readable without running the plugin's code, and its SQL migration files). All plugin code (the `onInstall`, `onEnable` and `onDisable` hooks, event handlers and jobs) runs in the worker, and there each plugin runs in a child process of its own, started by the worker and kept running while the plugin is on, the way thumbnails and file texts already run (`run-in-own-process`). The process starts with an empty environment (no `DATABASE_URL`, `SECRETS_KEY`, storage keys or mail password) and gets only what PaperStack hands it: its plugin token, its plugin settings and secrets, and the plain database login that reaches only its own schema (see "Each plugin reaches the database only through its own two logins"). It talks to the worker in plain-JSON messages, may import only the public `@octabyte-io/paperstack-plugin-sdk`, and calls the API over the private network (such as `http://api:3000/api/v1`) with its plugin token, like any outside script.

On self-hosted, plugins stay trusted: the admin put them there on purpose, and the process can still read files and use the network. The process is there so a broken plugin only breaks itself, not as a security wall. On Cloud (after v1.0), third-party plugin code never runs in the shared worker but in a separate runner with no core credentials; v0.9 builds nothing for it beyond this boundary, which lets plugins move there unchanged.

## Limits

- When Sara clicks Install, Enable or Disable, the api asks the worker to run the hook and waits for the answer. A hook that fails, takes more than 30 seconds (its process is then stopped), or can't run because the worker is down changes nothing, and the reason is shown.
- Each plugin process has a 256 MB memory cap set by the operating system, changeable with one setting (`PLUGIN_MEMORY_MB`).
- A plugin process that crashes or hits its cap is logged and started again on the plugin's next piece of work; the plugin is not turned off by itself. A plugin that fails to load never stops the api or the worker from starting.

## Considered Options

- **Inside the worker's own process** (the leaning at charting, and what Strapi, n8n and Backstage do): simplest, but one stuck or crashing plugin also stops thumbnails, file texts and every other plugin.
- **One worker thread per plugin**: cheaper (about 12 MB against about 40 MB), but native memory slips past its cap and a native crash takes the worker down.
- **One shared plugin-host process**: keeps core work safe, but one bad plugin still breaks every other plugin.
- **An import guard** (`module.registerHooks`) against loading core code: skipped, because without the core credentials core code reaches nothing, and the guard only catches honest mistakes.

## Consequences

- Hooks, event handlers and jobs share one home, so new kinds of plugin work add their own time limits there without moving anything.
- No live Drizzle or Nest object ever crosses into plugin code: the SDK context is plain data plus calls over messages or HTTP.
- The admin's click depends on the worker running; when it isn't, the lifecycle change is refused with a clear reason.

## Amendment: turning a plugin off always works

"Changes nothing" holds for Install and Enable only. Disable saves the plugin as off first and then runs `onDisable` as clean-up; if the hook fails, times out or the worker is down, the plugin stays off and the admin is warned, so a broken plugin can always be stopped. Uninstall runs no hook. See "A plugin is installed on or off per organization, and turning it off always works".
